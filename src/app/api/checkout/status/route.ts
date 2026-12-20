import { NextResponse } from 'next/server';
import { asaasService } from '@/lib/asaas';
import { type WhmAccountResult } from '@/lib/whm';
import { SAAS_PLANS } from '@/types/pricing';
import { verifyCheckoutStatusToken } from '@/lib/checkout-token';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { hostingProvisioningService } from '@/lib/hosting-provisioning';
import { parseHostingAffiliateExternalReference } from '@/lib/affiliate-referral';

type SafeProvisioning = Omit<WhmAccountResult, 'rawResponse'>;

const PAYMENT_ID_REGEX = /^[a-zA-Z0-9_-]{4,100}$/;

export async function GET(request: Request) {
  try {
    const hasIpHeader = Boolean(request.headers?.get?.('x-forwarded-for') || request.headers?.get?.('x-real-ip'));
    if (hasIpHeader) {
      const rl = checkRateLimit(`checkout-status:${getClientIp(request.headers)}`, 120, 5 * 60 * 1000);
      if (!rl.allowed) {
        return NextResponse.json(
          { error: 'Muitas consultas de status. Aguarde alguns segundos.' },
          { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } }
        );
      }
    }

    const { searchParams } = new URL(request.url);
    const paymentId = searchParams.get('paymentId')?.trim() || '';
    const domain = searchParams.get('domain')?.trim().toLowerCase() || '';
    const planId = searchParams.get('planId')?.trim() || '';
    const statusToken = searchParams.get('statusToken');

    if (!paymentId || !PAYMENT_ID_REGEX.test(paymentId)) {
      return NextResponse.json({ error: 'paymentId é obrigatório e deve ser válido' }, { status: 400 });
    }

    const plan =
      planId && Object.prototype.hasOwnProperty.call(SAAS_PLANS, planId)
        ? SAAS_PLANS[planId]
        : undefined;

    const wantsHostingProvision = Boolean(domain && plan && plan.module === 'hospedagem');
    const tokenPayload = wantsHostingProvision ? verifyCheckoutStatusToken(statusToken) : null;

    if (wantsHostingProvision && plan) {
      if (
        !tokenPayload
        || tokenPayload.paymentId !== paymentId
        || tokenPayload.domain !== domain
        || tokenPayload.planId !== plan.id
      ) {
        return NextResponse.json(
          { error: 'Autorização inválida para provisionamento de hospedagem.' },
          { status: 403 }
        );
      }
    }

    const payment = await asaasService.getPayment(paymentId);

    // No Asaas: RECEIVED ou CONFIRMED indicam liquidação confirmada
    const isPaid = payment.status === 'RECEIVED' || payment.status === 'CONFIRMED';

    let provisioning: SafeProvisioning | null = null;
    if (isPaid && wantsHostingProvision && plan && tokenPayload) {
      const expectedRef = `hosting:${plan.id}:${domain}`;
      const affiliateRef = parseHostingAffiliateExternalReference(payment.externalReference);
      const referenceMatches = payment.externalReference === expectedRef || (
        affiliateRef?.planId === plan.id
        && affiliateRef.domain === domain
        && affiliateRef.billingCycle === tokenPayload.cycle
      );
      if (payment.externalReference && !referenceMatches) {
        return NextResponse.json(
          { error: 'Pagamento não corresponde ao domínio ou plano solicitado.' },
          { status: 403 }
        );
      }

      const expectedAmount = tokenPayload.cycle === 'yearly' ? plan.annualTotal : plan.priceMonthly;
      if (typeof payment.value === 'number' && payment.value < expectedAmount - 0.01) {
        return NextResponse.json(
          { error: 'Valor pago inferior ao valor do plano solicitado.' },
          { status: 403 }
        );
      }

      // Le o provisionamento persistido (registro criado no checkout e atualizado
      // pelo webhook/outbox apos a confirmacao real do WHM). Nao chama o WHM aqui:
      // o provisionamento e disparado de forma assincrona e idempotente pelo
      // trabalhador de outbox, que tambem recupera falhas parciais.
      const persisted = await hostingProvisioningService.getByDomain(domain);
      if (persisted && persisted.status === 'active') {
        provisioning = {
          success: true,
          alreadyExists: false,
          domain: persisted.domain,
          username: persisted.username ?? '',
          password: '',
          cpanelUrl: persisted.cpanel_url ?? '',
          serverIp: persisted.server_ip ?? '',
          nameservers: [],
          package: persisted.package ?? '',
          message: 'Conta cPanel provisionada com sucesso.',
        };
      }
      // status pending/failed: provisioning permanece null. O cliente segue
      // consultando ate o trabalhador de outbox concluir (ou falhar definitivamente).
      // A confirmacao financeira do pagamento (isPaid) eh preservada independentemente.
    }

    return NextResponse.json({
      paymentId: payment.id,
      status: payment.status,
      isPaid,
      value: payment.value,
      clientPaymentDate: payment.clientPaymentDate,
      provisioning,
    });
  } catch (error: unknown) {
    console.error('[API Checkout Status] Erro ao consultar pagamento:', error);
    return NextResponse.json({ error: 'Não foi possível consultar o status do pagamento.' }, { status: 500 });
  }
}
