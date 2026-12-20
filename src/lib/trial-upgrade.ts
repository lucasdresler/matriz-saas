import { withTransaction } from '@/lib/db';
import { SAAS_PLANS } from '@/types/pricing';

const UPGRADE_REFERENCE_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function activatePaidTrialUpgrade(input: {
  externalReference?: string;
  subscriptionId?: string;
  customerId?: string;
  paymentValue?: number;
}): Promise<boolean> {
  const intentId = input.externalReference?.match(UPGRADE_REFERENCE_PATTERN)?.[0];
  if (!intentId && !input.subscriptionId) return false;

  return withTransaction(async (client) => {
    const result = await client.query(
      `SELECT i.id, i.organization_id, i.user_id, i.asaas_customer_id, i.plan_id, i.status,
              i.billing_cycle, i.expected_value, i.expected_currency,
              o.slug, l.email
       FROM public.agillex_checkout_intents i
       JOIN public.organizations o ON o.id = i.organization_id
       JOIN public.organization_members om
         ON om.organization_id = i.organization_id AND om.user_id = i.user_id
       JOIN public.leads l
         ON l.organization_id = i.organization_id
        AND LOWER(l.email) = LOWER((SELECT email FROM auth.users WHERE id = i.user_id))
       WHERE ($1::uuid IS NOT NULL AND i.id = $1::uuid)
          OR ($2::varchar IS NOT NULL AND i.asaas_subscription_id = $2)
       ORDER BY i.created_at DESC
       LIMIT 1
       FOR UPDATE OF i, o;`,
      [intentId || null, input.subscriptionId || null]
    );
    const intent = result.rows[0];
    if (!intent) return false;
    if (intent.slug === 'alllogic') {
      throw new Error('Uma assinatura de trial não pode reativar o workspace AllLogic.');
    }
    if (!input.customerId || input.customerId !== intent.asaas_customer_id) {
      throw new Error('O cliente do pagamento não corresponde à intenção de checkout.');
    }

    if (intent.status === 'active') return true;

    const plan =
      intent.plan_id && Object.prototype.hasOwnProperty.call(SAAS_PLANS, intent.plan_id)
        ? SAAS_PLANS[intent.plan_id]
        : undefined;
    if (!plan || plan.module === 'hospedagem' || plan.module === 'dominio') {
      throw new Error('O plano associado à intenção de checkout não é elegível para trial.');
    }

    // --- P3: validar contra o valor registrado na intenção (snapshot de preço),
    // não contra o preço corrente de SAAS_PLANS, que pode mudar entre a criação
    // da intenção e a confirmação do pagamento. Considera plano e ciclo de cobrança.
    if (input.paymentValue !== undefined && input.paymentValue !== null) {
      const snapshotValue =
        intent.expected_value !== null && intent.expected_value !== undefined
          ? Number(intent.expected_value)
          : null;
      const cycle = intent.billing_cycle ?? 'monthly';
      const planPrice = cycle === 'yearly' ? plan.annualTotal : plan.priceMonthly;
      const expectedValue = snapshotValue ?? planPrice;
      // Tolerância de arredondamento (centavos) para comparação de valores monetários.
      if (Math.abs(input.paymentValue - expectedValue) > 0.01) {
        throw new Error(
          `Valor do pagamento (${input.paymentValue}) não corresponde ao valor registrado na intenção de checkout (${expectedValue}).`
        );
      }
    }

    const leadResult = await client.query(
      `UPDATE public.leads
       SET service_interest = $1, updated_at = NOW()
       WHERE organization_id = $2
         AND LOWER(email) = LOWER($3)
         AND service_interest LIKE 'Trial 14 dias - %'
       RETURNING id;`,
      [`Assinatura Ativa - ${plan.name}`, intent.organization_id, intent.email]
    );
    if (!leadResult.rowCount) {
      throw new Error('Não foi possível localizar o lead de trial para reativar a conta.');
    }

    const upgradedModules =
      plan.module === 'combo'
        ? ['agenda', 'atendimento', 'crm', 'cobranca', 'reputacao', 'ged']
        : plan.module === 'atendimento'
          ? ['atendimento', 'crm']
          : [plan.module];

    await client.query(
      `UPDATE public.organizations
       SET plan = $1,
           enabled_modules = ARRAY(
             SELECT DISTINCT m FROM unnest(COALESCE(enabled_modules, ARRAY[]::text[]) || $2::text[]) AS m
           ),
           updated_at = NOW()
       WHERE id = $3 AND slug <> 'alllogic';`,
      [plan.name, upgradedModules, intent.organization_id]
    );
    await client.query(
      `UPDATE public.agillex_checkout_intents
       SET status = 'active', activated_at = COALESCE(activated_at, NOW())
       WHERE id = $1;`,
      [intent.id]
    );

    return true;
  });
}
