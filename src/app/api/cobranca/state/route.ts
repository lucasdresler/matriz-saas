import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { assertSession, assertOrganization, authErrorResponse, extractOrgIdFromQuery } from '@/lib/authz';

const DEFAULT_RULES = [
  {
    stage: 'preventivo',
    title: 'Lembrete Preventivo (2 dias antes)',
    daysOffset: -2,
    messageTemplate: 'Olá, {nome}! Lembrete amigável: sua fatura de {valor} vence em {vencimento}. Segue o Pix Copia e Cola para facilitar.',
  },
  {
    stage: 'vencimento',
    title: 'Aviso no Dia do Vencimento',
    daysOffset: 0,
    messageTemplate: 'Olá, {nome}! Hoje é o vencimento da sua fatura de {valor}. Pague instantaneamente via Pix e evite juros.',
  },
  {
    stage: 'atraso',
    title: 'Recuperação de Atraso (2 dias após)',
    daysOffset: 2,
    messageTemplate: 'Olá, {nome}! Identificamos uma pendência de {valor} vencida em {vencimento}. Regularize agora via Pix.',
  },
];

export async function GET(req: NextRequest) {
  try {
    const session = await assertSession(req);
    const org = await assertOrganization(session.userId, extractOrgIdFromQuery(req.nextUrl));

    const existingRules = await query(
      `SELECT id, organization_id AS "orgId", stage, title, days_offset AS "daysOffset",
              channel, message_template AS "messageTemplate", active
       FROM public.cobranca_rules
       WHERE organization_id = $1::uuid
       ORDER BY days_offset ASC;`,
      [org.organizationId]
    );

    let rules = existingRules.rows;
    if (rules.length === 0) {
      for (const r of DEFAULT_RULES) {
        await query(
          `INSERT INTO public.cobranca_rules (organization_id, stage, title, days_offset, channel, message_template, active)
           VALUES ($1::uuid, $2, $3, $4, 'whatsapp', $5, true)
           ON CONFLICT (organization_id, stage) DO NOTHING;`,
          [org.organizationId, r.stage, r.title, r.daysOffset, r.messageTemplate]
        );
      }
      const reloaded = await query(
        `SELECT id, organization_id AS "orgId", stage, title, days_offset AS "daysOffset",
                channel, message_template AS "messageTemplate", active
         FROM public.cobranca_rules
         WHERE organization_id = $1::uuid
         ORDER BY days_offset ASC;`,
        [org.organizationId]
      );
      rules = reloaded.rows;
    }

    const logsRes = await query(
      `SELECT id, organization_id AS "orgId", customer_name AS "customerName",
              customer_phone AS "customerPhone", payment_id AS "paymentId",
              value::float AS value, due_date AS "dueDate", stage, status,
              error_message AS "errorMessage",
              to_char(sent_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') AS "sentAt"
       FROM public.cobranca_logs
       WHERE organization_id = $1::uuid
       ORDER BY sent_at DESC
       LIMIT 50;`,
      [org.organizationId]
    );

    const invoicesRes = await query(
      `SELECT id, asaas_payment_id AS "asaasPaymentId", customer_name AS "customerName",
              customer_phone AS "customerPhone", description, amount::float AS amount,
              due_date::text AS "dueDate", status, pix_copia_cola AS "pixCopiaECola",
              invoice_url AS "invoiceUrl",
              to_char(paid_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') AS "paidAt",
              to_char(created_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY') AS "createdAt"
       FROM public.cobranca_invoices
       WHERE organization_id = $1::uuid
       ORDER BY created_at DESC
       LIMIT 100;`,
      [org.organizationId]
    ).catch(() => ({ rows: [] as any[] }));

    const subRes = await query(
      `SELECT asaas_account_id AS "asaasAccountId", wallet_id AS "walletId",
              account_status AS "accountStatus", cpf_cnpj AS "cpfCnpj"
       FROM public.organization_asaas_accounts
       WHERE organization_id = $1::uuid
       LIMIT 1;`,
      [org.organizationId]
    ).catch(() => ({ rows: [] as any[] }));

    const invs = invoicesRes.rows;
    const totalInvoices = invs.length;
    const paidInvs = invs.filter((i: any) => i.status === 'paid');
    const overdueInvs = invs.filter((i: any) => i.status === 'overdue');
    const recoveredMonthAmount = paidInvs.reduce((acc: number, i: any) => acc + Number(i.amount || 0), 0);
    const liquidationRatePct = totalInvoices > 0 ? Math.round((paidInvs.length / totalInvoices) * 100) : 0;
    const overdueRatePct = totalInvoices > 0 ? Math.round((overdueInvs.length / totalInvoices) * 100) : 0;

    return NextResponse.json({
      success: true,
      rules,
      logs: logsRes.rows,
      invoices: invs,
      subaccount: subRes.rows[0]
        ? { connected: true, ...subRes.rows[0] }
        : { connected: false },
      metrics: {
        monitoredCount: totalInvoices || logsRes.rows.length,
        liquidationRatePct,
        recoveredMonthAmount,
        overdueRatePct,
        paidCount: paidInvs.length,
        overdueCount: overdueInvs.length,
      },
    });
  } catch (error: any) {
    if (error?.name === 'AuthError') return authErrorResponse(error);
    console.error('[CobrancaState GET]', error);
    return NextResponse.json({ error: 'Erro ao carregar dados de Cobrança.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await assertSession(req);
    const body = await req.json();
    const org = await assertOrganization(session.userId, typeof body?.orgId === 'string' ? body.orgId : null);

    if (body?.action === 'toggle_rule' && body?.ruleId) {
      const updated = await query(
        `UPDATE public.cobranca_rules
         SET active = $1, updated_at = NOW()
         WHERE id = $2::uuid AND organization_id = $3::uuid
         RETURNING id, active;`,
        [Boolean(body.active), body.ruleId, org.organizationId]
      );
      if (updated.rowCount === 0) return NextResponse.json({ error: 'Regra não encontrada.' }, { status: 404 });
      return NextResponse.json({ success: true, rule: updated.rows[0] });
    }

    if (body?.action === 'update_rule_template' && body?.ruleId && typeof body?.messageTemplate === 'string') {
      const updated = await query(
        `UPDATE public.cobranca_rules
         SET message_template = $1, updated_at = NOW()
         WHERE id = $2::uuid AND organization_id = $3::uuid
         RETURNING id, message_template AS "messageTemplate";`,
        [body.messageTemplate.trim().slice(0, 1500), body.ruleId, org.organizationId]
      );
      if (updated.rowCount === 0) return NextResponse.json({ error: 'Regra não encontrada.' }, { status: 404 });
      return NextResponse.json({ success: true, rule: updated.rows[0] });
    }

    if (body?.action === 'log_notification') {
      const inserted = await query(
        `INSERT INTO public.cobranca_logs (
           organization_id, customer_name, customer_phone, payment_id, value, due_date, stage, status, error_message
         ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, organization_id AS "orgId", customer_name AS "customerName",
                   customer_phone AS "customerPhone", payment_id AS "paymentId",
                   value::float AS value, due_date AS "dueDate", stage, status,
                   error_message AS "errorMessage",
                   to_char(sent_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') AS "sentAt";`,
        [
          org.organizationId,
          String(body.customerName || 'Cliente').slice(0, 255),
          String(body.customerPhone || '').slice(0, 50),
          body.paymentId ? String(body.paymentId).slice(0, 150) : null,
          Number(body.value || 0),
          body.dueDate ? String(body.dueDate).slice(0, 30) : null,
          String(body.stage || 'vencimento').slice(0, 30),
          String(body.status || 'sent').slice(0, 30),
          body.errorMessage ? String(body.errorMessage) : null,
        ]
      );
      return NextResponse.json({ success: true, log: inserted.rows[0] });
    }

    return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 });
  } catch (error: any) {
    if (error?.name === 'AuthError') return authErrorResponse(error);
    console.error('[CobrancaState POST]', error);
    return NextResponse.json({ error: 'Erro ao salvar dados de Cobrança.' }, { status: 500 });
  }
}
