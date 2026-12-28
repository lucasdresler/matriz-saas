import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { asaasService } from '@/lib/asaas';
import {
  assertSessionAndOrganization,
  authErrorResponse,
  extractOrgIdFromBody,
  extractOrgIdFromQuery,
} from '@/lib/authz';

async function computePartnerWholesaleSummary(partnerOrgId: string) {
  const clientsRes = await query(
    `SELECT id, name, plan, monthly_price_cents
     FROM public.organizations
     WHERE parent_partner_id = $1::uuid
     ORDER BY name ASC;`,
    [partnerOrgId]
  );

  const activeClientsCount = clientsRes.rows.length;
  const discountPercent = activeClientsCount >= 20 ? 30 : activeClientsCount >= 10 ? 25 : 20;
  const grossCents = clientsRes.rows.reduce(
    (acc: number, row: any) => acc + Number(row.monthly_price_cents || 0),
    0
  );
  const discountCents = Math.round(grossCents * (discountPercent / 100));
  const netCents = Math.max(0, grossCents - discountCents);

  return {
    activeClientsCount,
    discountPercent,
    grossCents,
    discountCents,
    netCents,
  };
}

export async function GET(req: NextRequest) {
  try {
    const { session, org } = await assertSessionAndOrganization(
      req,
      extractOrgIdFromQuery(new URL(req.url))
    );

    const userRes = await query(
      `SELECT role FROM auth.users WHERE id = $1 LIMIT 1;`,
      [session.userId]
    );
    const role = userRes.rows[0]?.role;
    if (role !== 'super_admin' && role !== 'agency_admin') {
      return NextResponse.json({ error: 'Acesso restrito a parceiros e administradores.' }, { status: 403 });
    }

    const summary = await computePartnerWholesaleSummary(org.organizationId);
    const invoicesRes = await query(
      `SELECT id, reference_month, active_clients_count, discount_percent,
              gross_cents, discount_cents, net_cents, invoice_url, bank_slip_url, status, created_at
       FROM public.partner_invoices
       WHERE partner_org_id = $1::uuid
       ORDER BY created_at DESC
       LIMIT 24;`,
      [org.organizationId]
    );

    return NextResponse.json({
      success: true,
      summary,
      invoices: invoicesRes.rows,
    });
  } catch (error) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[Partner Billing GET] Erro:', error);
    return NextResponse.json({ error: 'Erro ao carregar faturamento atacado.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { session, org } = await assertSessionAndOrganization(
      req,
      extractOrgIdFromBody(body)
    );

    const userRes = await query(
      `SELECT role, email, name, cpf_cnpj FROM auth.users WHERE id = $1 LIMIT 1;`,
      [session.userId]
    );
    const user = userRes.rows[0];
    if (!user || (user.role !== 'super_admin' && user.role !== 'agency_admin')) {
      return NextResponse.json({ error: 'Acesso restrito a parceiros e administradores.' }, { status: 403 });
    }

    const summary = await computePartnerWholesaleSummary(org.organizationId);
    if (summary.activeClientsCount === 0 || summary.netCents < 500) {
      return NextResponse.json(
        { error: 'Adicione ao menos 1 sub-cliente com mensalidade definida (valor líquido mínimo R$ 5,00) para gerar a fatura.' },
        { status: 400 }
      );
    }

    const profileRes = await query(
      `SELECT * FROM public.partner_profiles WHERE organization_id = $1::uuid LIMIT 1;`,
      [org.organizationId]
    );
    const profile = profileRes.rows[0];
    const cpfCnpj = profile?.cnpj || user.cpf_cnpj || '';
    if (!cpfCnpj) {
      return NextResponse.json(
        { error: 'CPF/CNPJ da empresa parceira não encontrado para emissão de cobrança no Asaas.' },
        { status: 400 }
      );
    }

    const customer = await asaasService.createOrUpdateCustomer({
      name: profile?.legal_rep_name || user.name || org.organizationSlug,
      email: profile?.email || user.email,
      cpfCnpj,
      phone: profile?.phone || undefined,
      companyName: profile?.company_name || org.organizationSlug,
      postalCode: profile?.postal_code || undefined,
      address: profile?.address || undefined,
      addressNumber: profile?.address_number || undefined,
      complement: profile?.complement || undefined,
      province: profile?.neighborhood || undefined,
      municipalInscription: profile?.municipal_registration || undefined,
    });

    const due = new Date();
    due.setDate(due.getDate() + 5);
    const dueDate = due.toISOString().split('T')[0];
    const referenceMonth = new Date().toISOString().slice(0, 7);

    const payment = await asaasService.createPayment({
      customer: customer.id,
      billingType: 'UNDEFINED',
      value: Number((summary.netCents / 100).toFixed(2)),
      dueDate,
      description: `AllLogic White Label (${referenceMonth}) — ${summary.activeClientsCount} cliente(s) · ${summary.discountPercent}% OFF`,
      externalReference: `wl_invoice:${org.organizationId}:${referenceMonth}`,
    });

    const insertRes = await query(
      `INSERT INTO public.partner_invoices (
         partner_org_id, reference_month, active_clients_count, discount_percent,
         gross_cents, discount_cents, net_cents, asaas_customer_id, asaas_payment_id,
         invoice_url, bank_slip_url, status
       ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING id, reference_month, active_clients_count, discount_percent,
                 gross_cents, discount_cents, net_cents, invoice_url, bank_slip_url, status, created_at;`,
      [
        org.organizationId,
        referenceMonth,
        summary.activeClientsCount,
        summary.discountPercent,
        summary.grossCents,
        summary.discountCents,
        summary.netCents,
        customer.id,
        payment.id,
        payment.invoiceUrl || null,
        payment.bankSlipUrl || null,
        payment.status || 'PENDING',
      ]
    );

    return NextResponse.json({
      success: true,
      summary,
      invoice: insertRes.rows[0],
    });
  } catch (error) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[Partner Billing POST] Erro:', error);
    return NextResponse.json(
      { error: (error as Error)?.message || 'Erro ao gerar fatura atacado no Asaas.' },
      { status: 500 }
    );
  }
}
