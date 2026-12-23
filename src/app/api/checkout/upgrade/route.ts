import { NextRequest, NextResponse } from 'next/server';
import { asaasService } from '@/lib/asaas';
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/auth';
import { query, withTransaction } from '@/lib/db';
import { getPlanPrice, SAAS_PLANS } from '@/types/pricing';
import {
  getAffiliateCategoryForModule,
  getAffiliateClickAtFromRequest,
  getAffiliateClickProofFromRequest,
  getAffiliateCodeFromRequest,
  normalizeAffiliateCode,
  resolveAffiliateAttributionFromRequest,
  registerAffiliatePaymentReference,
} from '@/lib/affiliate-referral';

const BILLING_CYCLES = new Set(['monthly', 'yearly']);
const UPGRADE_BILLING_METHODS = new Set(['CREDIT_CARD', 'DEBIT_CARD', 'PIX', 'BOLETO']);

export async function POST(request: NextRequest) {
  try {
    const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = token ? await verifySessionToken(token) : null;
    if (typeof session?.userId !== 'string' || typeof session.email !== 'string') {
      return NextResponse.json({ error: 'Entre na sua conta para contratar um plano.' }, { status: 401 });
    }
    if (!asaasService.hasCredentials()) {
      return NextResponse.json({ error: 'A contratação está temporariamente indisponível.' }, { status: 503 });
    }

    const body = await request.json();
    const planId = typeof body.planId === 'string' ? body.planId : '';
    const cycle = typeof body.cycle === 'string' ? body.cycle : 'monthly';
    const billingMethod = typeof body.billingMethod === 'string' ? body.billingMethod.toUpperCase() : 'CREDIT_CARD';
    const cpfCnpj = typeof body.cpfCnpj === 'string' ? body.cpfCnpj.trim() : '';
    const postalCode = typeof body.postalCode === 'string' ? body.postalCode.trim() : '';
    const addressNumber = typeof body.addressNumber === 'string' ? body.addressNumber.trim() : '';
    const creditCard = body.creditCard;
    const plan =
      planId && Object.prototype.hasOwnProperty.call(SAAS_PLANS, planId)
        ? SAAS_PLANS[planId]
        : undefined;

    if (!plan || plan.module === 'hospedagem' || plan.module === 'dominio') {
      return NextResponse.json({ error: 'Plano inválido ou indisponível para esta contratação.' }, { status: 400 });
    }
    if (!BILLING_CYCLES.has(cycle)) {
      return NextResponse.json({ error: 'Ciclo de cobrança inválido.' }, { status: 400 });
    }
    if (!UPGRADE_BILLING_METHODS.has(billingMethod)) {
      return NextResponse.json({ error: 'Forma de pagamento inválida.' }, { status: 400 });
    }

    const expectedValue = cycle === 'yearly' ? plan.annualTotal : plan.priceMonthly;
    if (!cpfCnpj) {
      return NextResponse.json({ error: 'Informe o CPF ou CNPJ para faturamento.' }, { status: 400 });
    }
    if (
      billingMethod === 'CREDIT_CARD' &&
      (postalCode.replace(/\D/g, '').length !== 8 ||
        !addressNumber ||
        typeof creditCard?.number !== 'string' ||
        !creditCard.number.trim() ||
        typeof creditCard?.holderName !== 'string' ||
        !creditCard.holderName.trim() ||
        typeof creditCard?.expiryMonth !== 'string' ||
        !creditCard.expiryMonth.trim() ||
        typeof creditCard?.expiryYear !== 'string' ||
        !creditCard.expiryYear.trim() ||
        typeof creditCard?.ccv !== 'string' ||
        !creditCard.ccv.trim())
    ) {
      return NextResponse.json({ error: 'Informe CPF/CNPJ, CEP, número do endereço e todos os dados do cartão.' }, { status: 400 });
    }

    const accountResult = await query(
      `SELECT o.id, o.name AS company_name, o.whatsapp_phone, o.affiliate_code, u.name, u.email
       FROM public.organization_members om
       JOIN public.organizations o ON o.id = om.organization_id
       JOIN auth.users u ON u.id = om.user_id
       WHERE om.user_id = $1
         AND om.role = 'owner'
         AND o.slug <> 'alllogic'
         AND EXISTS (
           SELECT 1
           FROM public.leads l
           WHERE l.organization_id = o.id
             AND LOWER(l.email) = LOWER(u.email)
             AND (
               l.service_interest LIKE 'Trial 14 dias - %'
               OR l.service_interest LIKE 'Assinatura Ativa - %'
               OR l.service_interest LIKE 'Aguardando Pagamento - %'
             )
         )
       ORDER BY o.created_at DESC
       LIMIT 2;`,
      [session.userId]
    );
    if (accountResult.rows.length > 1) {
      return NextResponse.json(
        { error: 'Esta conta possui mais de um workspace de teste. Fale com o suporte para concluir a contratação.' },
        { status: 409 }
      );
    }
    const account = accountResult.rows[0];
    if (!account || account.email.toLowerCase() !== session.email.toLowerCase()) {
      return NextResponse.json({ error: 'Não encontramos o workspace de teste desta conta.' }, { status: 404 });
    }

    const phone = typeof body.phone === 'string' ? body.phone.trim() : account.whatsapp_phone || '';
    if (phone.replace(/\D/g, '').length < 10) {
      return NextResponse.json({ error: 'Informe um telefone com DDD para os dados do titular.' }, { status: 400 });
    }

    const cookieAffiliateCode = getAffiliateCodeFromRequest(request);
    const affiliateAttribution = await resolveAffiliateAttributionFromRequest(request, {
      email: account.email,
      phone,
      cnpj: cpfCnpj,
      currentAffiliateCode: cookieAffiliateCode || normalizeAffiliateCode(account.affiliate_code),
      currentAffiliateClickedAt: cookieAffiliateCode ? getAffiliateClickAtFromRequest(request) : null,
      currentAffiliateClickProof: cookieAffiliateCode ? getAffiliateClickProofFromRequest(request) : null,
    });
    const affiliateCode = affiliateAttribution.affiliateCode;
    const manualLeadProtocol = affiliateAttribution.manualLeadProtocol;
    const affiliateCategory = getAffiliateCategoryForModule(plan.module);

    const customer = await asaasService.createOrUpdateCustomer({
      name: account.name || account.company_name,
      email: account.email,
      cpfCnpj,
      phone,
      companyName: account.company_name,
    });

    const intent = await withTransaction(async (client) => {
      await client.query('SELECT id FROM public.organizations WHERE id = $1 FOR UPDATE;', [account.id]);
      const pending = await client.query(
        `SELECT id
         FROM public.agillex_checkout_intents
         WHERE organization_id = $1 AND status IN ('creating', 'pending')
         LIMIT 1;`,
        [account.id]
      );
      if (pending.rowCount) {
        throw new Error('Já existe uma contratação aguardando confirmação para este workspace.');
      }

      const cleanDoc = cpfCnpj.replace(/\D/g, '');
      if (cleanDoc) {
        await client.query(
          `UPDATE public.organizations
           SET cpf_cnpj = COALESCE(cpf_cnpj, $1),
               affiliate_code = COALESCE($2, affiliate_code),
               updated_at = NOW()
           WHERE id = $3;`,
          [cleanDoc, affiliateCode || null, account.id]
        );
        await client.query(
          `UPDATE auth.users
           SET cpf_cnpj = COALESCE(cpf_cnpj, $1)
           WHERE id = $2
             AND NOT EXISTS (SELECT 1 FROM auth.users u2 WHERE u2.cpf_cnpj = $1 AND u2.id <> $2);`,
          [cleanDoc, session.userId]
        );
      } else if (affiliateCode) {
        await client.query(
          'UPDATE public.organizations SET affiliate_code = $1, updated_at = NOW() WHERE id = $2;',
          [affiliateCode, account.id]
        );
      }

      const created = await client.query(
        `INSERT INTO public.agillex_checkout_intents
           (organization_id, user_id, asaas_customer_id, plan_id, billing_cycle,
            expected_value, expected_currency, affiliate_code, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'BRL', $7, 'creating')
         RETURNING id;`,
        [account.id, session.userId, customer.id, planId, cycle, expectedValue, affiliateCode]
      );
      return created.rows[0];
    });

    try {
      const planPrice = getPlanPrice(plan, cycle as 'monthly' | 'yearly');
      const today = new Date().toISOString().slice(0, 10);
      const description = `Assinatura ${plan.name} (${cycle === 'yearly' ? 'Anual' : 'Mensal'}) - Agillex`;

      if (billingMethod === 'DEBIT_CARD') {
        const payment = await asaasService.createPayment({
          customer: customer.id,
          billingType: 'UNDEFINED',
          value: planPrice,
          dueDate: today,
          description,
          externalReference: intent.id,
        });

        try {
          await query(
            `UPDATE public.agillex_checkout_intents
             SET status = CASE WHEN status = 'active' THEN status ELSE 'pending' END
             WHERE id = $1;`,
            [intent.id]
          );
          if (affiliateCode && affiliateCategory) {
            await registerAffiliatePaymentReference({
              affiliateCode,
              planId: plan.id,
              category: affiliateCategory,
              billingCycle: cycle as 'monthly' | 'yearly',
              originalAmount: expectedValue,
              paymentId: payment.id,
              manualLeadProtocol,
            });
          }
        } catch (persistError) {
          console.error('[Checkout Upgrade] Cobrança de débito criada no Asaas, mas falhou persistência local:', persistError);
        }

        return NextResponse.json({
          success: true,
          upgrade: true,
          billingMethod: 'DEBIT_CARD',
          status: 'pending',
          intentId: intent.id,
          paymentId: payment.id,
          invoiceUrl: payment.invoiceUrl,
          plan: plan.name,
          amount: planPrice,
          message: 'Cobrança gerada! Conclua o pagamento no Cartão de Débito pelo checkout seguro Asaas.',
        });
      }

      const subscription = await asaasService.createSubscription({
        customer: customer.id,
        billingType: billingMethod as 'CREDIT_CARD' | 'PIX' | 'BOLETO',
        value: planPrice,
        nextDueDate: billingMethod === 'BOLETO'
          ? new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10)
          : today,
        cycle: cycle === 'yearly' ? 'YEARLY' : 'MONTHLY',
        description,
        externalReference: intent.id,
        ...(billingMethod === 'CREDIT_CARD'
          ? {
              creditCard,
              creditCardHolderInfo: {
                name: account.name || account.company_name,
                email: account.email,
                cpfCnpj,
                postalCode,
                addressNumber,
                phone,
              },
            }
          : {}),
      });

      let firstPayment: { id: string; bankSlipUrl?: string; invoiceUrl?: string } | null = null;
      if (billingMethod === 'PIX' || billingMethod === 'BOLETO') {
        const subPayments = await asaasService.getSubscriptionPayments(subscription.id);
        if (subPayments[0]?.id) {
          firstPayment = subPayments[0];
        } else {
          firstPayment = await asaasService.createPayment({
            customer: customer.id,
            billingType: billingMethod,
            value: planPrice,
            dueDate: billingMethod === 'BOLETO'
              ? new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10)
              : today,
            description,
            externalReference: intent.id,
          });
        }
      }

      try {
        await query(
          `UPDATE public.agillex_checkout_intents
           SET asaas_subscription_id = $1,
               status = CASE WHEN status = 'active' THEN status ELSE 'pending' END
           WHERE id = $2;`,
          [subscription.id, intent.id]
        );
        if (affiliateCode && affiliateCategory) {
          await registerAffiliatePaymentReference({
            affiliateCode,
            planId: plan.id,
            category: affiliateCategory,
            billingCycle: cycle as 'monthly' | 'yearly',
            originalAmount: expectedValue,
            subscriptionId: subscription.id,
            paymentId: firstPayment?.id,
            manualLeadProtocol,
          });
        }
      } catch (persistError) {
        console.error('[Checkout Upgrade] Assinatura criada no Asaas, mas falhou persistência local:', {
          intentId: intent.id,
          subscriptionId: subscription.id,
          error: persistError instanceof Error ? persistError.message : String(persistError),
        });
      }

      if (billingMethod === 'PIX' && firstPayment?.id) {
        const qr = await asaasService.getPixQrCode(firstPayment.id);
        return NextResponse.json({
          success: true,
          upgrade: true,
          billingMethod: 'PIX',
          status: 'pending',
          intentId: intent.id,
          paymentId: firstPayment.id,
          plan: plan.name,
          amount: planPrice,
          qrCodeBase64: qr.encodedImage,
          copyPaste: qr.payload,
          expirationDate: qr.expirationDate,
          message: 'Código PIX gerado! Realize o pagamento para ativar seu plano.',
        });
      }

      if (billingMethod === 'BOLETO' && firstPayment?.id) {
        return NextResponse.json({
          success: true,
          upgrade: true,
          billingMethod: 'BOLETO',
          status: 'pending',
          intentId: intent.id,
          paymentId: firstPayment.id,
          plan: plan.name,
          amount: planPrice,
          bankSlipUrl: firstPayment.bankSlipUrl,
          invoiceUrl: firstPayment.invoiceUrl,
          message: 'Boleto bancário gerado! Após a compensação, seu plano será ativado.',
        });
      }

      return NextResponse.json({
        success: true,
        upgrade: true,
        billingMethod: 'CREDIT_CARD',
        status: 'pending',
        intentId: intent.id,
        plan: plan.name,
        message: 'A assinatura foi enviada para processamento. O acesso será liberado após a confirmação do pagamento.',
      });
    } catch (error) {
      await query(
        `UPDATE public.agillex_checkout_intents
         SET status = 'failed'
         WHERE id = $1 AND status = 'creating';`,
        [intent.id]
      );
      throw error;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Não foi possível iniciar a contratação.';
    if (message.includes('Já existe uma contratação aguardando')) {
      return NextResponse.json({ error: message }, { status: 409 });
    }
    console.error('[Checkout Upgrade] Falha ao criar assinatura:', error);
    return NextResponse.json({ error: 'Não foi possível processar a contratação. Tente novamente.' }, { status: 502 });
  }
}
