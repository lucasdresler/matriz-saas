import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { optionalEnv } from '@/lib/env';
import { AsaasService } from '@/lib/asaas';
import { decryptTenantSecret } from '@/lib/secret-box';
import { assertPlanEntitlement } from '@/lib/plan-entitlements';
import { sendTenantWhatsAppText } from '@/lib/evolution';
import {
  assertSessionAndOrganization,
  authErrorResponse,
  extractOrgIdFromBody,
  extractOrgIdFromQuery,
} from '@/lib/authz';

export async function GET(req: NextRequest) {
  try {
    const { org } = await assertSessionAndOrganization(req, extractOrgIdFromQuery(req.nextUrl));
    const res = await query(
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
    );
    return NextResponse.json({ success: true, invoices: res.rows });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') return authErrorResponse(error);
    console.error('[Cobrança Invoices GET]', error);
    return NextResponse.json({ error: 'Erro ao listar cobranças.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { org } = await assertSessionAndOrganization(req, extractOrgIdFromBody(body));
    const entitlements = await assertPlanEntitlement(org.organizationId, 'cobranca');

    const customerName = String(body?.customerName || '').trim();
    const customerPhone = String(body?.customerPhone || '').replace(/\D/g, '');
    const customerCpfCnpj = String(body?.customerCpfCnpj || '').replace(/\D/g, '');
    const customerEmail = String(body?.customerEmail || '').trim().toLowerCase();
    const description = String(body?.description || 'Serviço / Fatura').trim().slice(0, 450);
    const amount = Number(body?.amount);
    const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.dueDate || ''))
      ? String(body.dueDate)
      : new Date().toISOString().slice(0, 10);
    const billingType = body?.billingType === 'BOLETO' ? 'BOLETO' : 'PIX';
    const sendNow = body?.sendWhatsApp !== false;

    if (!customerName || customerPhone.length < 10 || customerCpfCnpj.length < 11) {
      return NextResponse.json(
        { error: 'Nome, telefone WhatsApp e CPF/CNPJ do cliente são obrigatórios.' },
        { status: 400 }
      );
    }
    if (!Number.isFinite(amount) || amount < 5) {
      return NextResponse.json(
        { error: 'Valor mínimo de cobrança Asaas é R$ 5,00.' },
        { status: 400 }
      );
    }

    // Verificar cota mensal do plano (50 / 200 / 600 cobranças por mês)
    if (!entitlements.isMaster) {
      const countRes = await query(
        `SELECT COUNT(*)::int AS total
         FROM public.cobranca_invoices
         WHERE organization_id = $1::uuid AND created_at >= date_trunc('month', NOW());`,
        [org.organizationId]
      );
      const count = Number(countRes.rows[0]?.total ?? 0);
      if (count >= entitlements.quotas.cobrancaMonthlyLimit) {
        return NextResponse.json(
          {
            error: `Limite mensal de ${entitlements.quotas.cobrancaMonthlyLimit} cobranças atingido neste plano. Faça upgrade para emitir mais.`,
          },
          { status: 403 }
        );
      }
    }

    // Buscar subconta Asaas da organização
    const accRes = await query(
      `SELECT api_key_encrypted, wallet_id FROM public.organization_asaas_accounts WHERE organization_id = $1::uuid LIMIT 1;`,
      [org.organizationId]
    );
    if (!accRes.rows[0]?.api_key_encrypted) {
      return NextResponse.json(
        {
          error: 'Ative sua Subconta Asaas na aba "Subconta & Taxa R$ 1,99" antes de emitir cobranças reais.',
          subaccountRequired: true,
        },
        { status: 400 }
      );
    }

    const tenantApiKey = decryptTenantSecret(String(accRes.rows[0].api_key_encrypted));
    const tenantAsaas = new AsaasService({ apiKey: tenantApiKey });

    const customer = await tenantAsaas.createOrUpdateCustomer({
      name: customerName,
      email: customerEmail || `cliente-${customerPhone}@agillex.com.br`,
      cpfCnpj: customerCpfCnpj,
      phone: customerPhone,
    });

    const splitWallet = optionalEnv('ALLLOGIC_SPLIT_WALLET_ID')?.trim();
    const split =
      splitWallet && splitWallet !== accRes.rows[0].wallet_id && amount > 6
        ? [{ walletId: splitWallet, fixedValue: 1.99 }]
        : undefined;

    const payment = await tenantAsaas.createPayment({
      customer: customer.id,
      billingType,
      value: amount,
      dueDate,
      description,
      externalReference: `org:${org.organizationId}`,
      split,
    });

    let pixCopiaECola: string | null = null;
    let pixQrBase64: string | null = null;
    if (billingType === 'PIX') {
      const qr = await tenantAsaas.getPixQrCode(payment.id).catch(() => null);
      if (qr) {
        pixCopiaECola = qr.payload || null;
        pixQrBase64 = qr.encodedImage || null;
      }
    }

    const inserted = await query(
      `INSERT INTO public.cobranca_invoices (
         organization_id, asaas_payment_id, customer_name, customer_phone,
         customer_cpf_cnpj, customer_email, description, amount, due_date,
         status, pix_copia_cola, pix_qr_base64, invoice_url
       ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9::date, 'pending', $10, $11, $12)
       RETURNING id, asaas_payment_id AS "asaasPaymentId", customer_name AS "customerName",
                 customer_phone AS "customerPhone", description, amount::float AS amount,
                 due_date::text AS "dueDate", status, pix_copia_cola AS "pixCopiaECola",
                 invoice_url AS "invoiceUrl",
                 to_char(created_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY') AS "createdAt";`,
      [
        org.organizationId,
        payment.id,
        customerName,
        customerPhone,
        customerCpfCnpj,
        customerEmail || null,
        description,
        amount,
        dueDate,
        pixCopiaECola,
        pixQrBase64,
        payment.invoiceUrl || payment.bankSlipUrl || null,
      ]
    );

    let whatsappDelivered = false;
    if (sendNow) {
      const valorFmt = amount.toFixed(2).replace('.', ',');
      const dataFmt = dueDate.split('-').reverse().join('/');
      const msg = pixCopiaECola
        ? `Olá, *${customerName}*! Sua cobrança referente a *${description}* no valor de *R$ ${valorFmt}* (vencimento ${dataFmt}) está pronta.\n\n💠 *Pix Copia e Cola:*\n${pixCopiaECola}\n\n🔗 Link da fatura: ${payment.invoiceUrl || ''}`
        : `Olá, *${customerName}*! Sua fatura referente a *${description}* no valor de *R$ ${valorFmt}* (vencimento ${dataFmt}) foi gerada.\n\n🔗 Acesse sua fatura: ${payment.invoiceUrl || payment.bankSlipUrl || ''}`;

      whatsappDelivered = await sendTenantWhatsAppText(org.organizationId, customerPhone, msg);
      await query(
        `INSERT INTO public.cobranca_logs (
           organization_id, customer_name, customer_phone, payment_id, value, due_date, stage, status
         ) VALUES ($1::uuid, $2, $3, $4, $5, $6, 'emissao', $7);`,
        [org.organizationId, customerName, customerPhone, payment.id, amount, dueDate, whatsappDelivered ? 'sent' : 'failed']
      ).catch(() => {});
    }

    return NextResponse.json({
      success: true,
      invoice: inserted.rows[0],
      whatsappDelivered,
    });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') return authErrorResponse(error);
    if ((error as { statusCode?: number })?.statusCode) {
      return NextResponse.json(
        { error: (error as Error).message },
        { status: (error as { statusCode: number }).statusCode }
      );
    }
    console.error('[Cobrança Invoices POST]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro ao emitir cobrança.' },
      { status: 500 }
    );
  }
}
