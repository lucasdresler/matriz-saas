import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { sendTenantWhatsAppText } from '@/lib/evolution';

function verifyScryptToken(provided: string, storedHash: string): boolean {
  try {
    const [salt, key] = storedHash.split(':');
    if (!salt || !key) return false;
    const derived = crypto.scryptSync(provided, salt, 64);
    const keyBuf = Buffer.from(key, 'hex');
    if (keyBuf.length !== derived.length) return false;
    return crypto.timingSafeEqual(keyBuf, derived);
  } catch {
    return false;
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ orgId: string }> }
) {
  const { orgId } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orgId)) {
    return NextResponse.json({ error: 'Organização inválida.' }, { status: 400 });
  }

  const accRes = await query(
    `SELECT webhook_auth_token_hash FROM public.organization_asaas_accounts WHERE organization_id = $1::uuid LIMIT 1;`,
    [orgId]
  ).catch(() => ({ rows: [] as Array<{ webhook_auth_token_hash?: string }> }));

  const storedHash = accRes.rows[0]?.webhook_auth_token_hash;
  const headerToken = req.headers.get('asaas-access-token') || '';
  if (!storedHash || !headerToken || !verifyScryptToken(headerToken, storedHash)) {
    return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 });
  }

  const payload = await req.json().catch(() => null);
  const event = String(payload?.event || '');
  const paymentId = typeof payload?.payment?.id === 'string' ? payload.payment.id : '';
  if (!paymentId) {
    return NextResponse.json({ received: true });
  }

  if (event === 'PAYMENT_RECEIVED' || event === 'PAYMENT_CONFIRMED') {
    const upd = await query(
      `UPDATE public.cobranca_invoices
       SET status = 'paid', paid_at = COALESCE(paid_at, NOW()), updated_at = NOW()
       WHERE asaas_payment_id = $1 AND organization_id = $2::uuid AND status <> 'paid'
       RETURNING id, customer_name, customer_phone, amount::float AS amount, description;`,
      [paymentId, orgId]
    );
    const inv = upd.rows[0];
    if (inv?.customer_phone) {
      const msg = `✅ Pagamento confirmado! Recebemos o seu pagamento de *R$ ${Number(inv.amount).toFixed(2).replace('.', ',')}* referente a *${inv.description}*. Obrigado, *${inv.customer_name}*!`;
      await sendTenantWhatsAppText(orgId, inv.customer_phone, msg).catch(() => false);
      await query(
        `INSERT INTO public.cobranca_logs (
           organization_id, customer_name, customer_phone, payment_id, value, stage, status
         ) VALUES ($1::uuid, $2, $3, $4, $5, 'confirmado', 'sent');`,
        [orgId, inv.customer_name, inv.customer_phone, paymentId, inv.amount]
      ).catch(() => {});
    }
  } else if (event === 'PAYMENT_OVERDUE') {
    await query(
      `UPDATE public.cobranca_invoices
       SET status = 'overdue', updated_at = NOW()
       WHERE asaas_payment_id = $1 AND organization_id = $2::uuid AND status = 'pending';`,
      [paymentId, orgId]
    );
  }

  return NextResponse.json({ received: true });
}
