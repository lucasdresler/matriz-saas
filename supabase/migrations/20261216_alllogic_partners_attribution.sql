-- AllLogic Partners: atribuição e referência de pagamentos para comissões.
-- Aplicar no PostgreSQL do Agillex Hub antes de habilitar o worker de eventos.

ALTER TABLE public.organizations
    ADD COLUMN IF NOT EXISTS affiliate_code VARCHAR(32);

ALTER TABLE public.agillex_checkout_intents
    ADD COLUMN IF NOT EXISTS affiliate_code VARCHAR(32);

CREATE TABLE IF NOT EXISTS public.affiliate_payment_refs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    affiliate_code VARCHAR(32) NOT NULL,
    plan_id VARCHAR(100) NOT NULL,
    category VARCHAR(30) NOT NULL CHECK (category IN ('saas', 'hosting', 'website', 'custom')),
    billing_cycle VARCHAR(10) NOT NULL CHECK (billing_cycle IN ('monthly', 'yearly')),
    asaas_payment_id VARCHAR(100),
    asaas_subscription_id VARCHAR(100),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT affiliate_payment_refs_has_asaas_ref
        CHECK (asaas_payment_id IS NOT NULL OR asaas_subscription_id IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_affiliate_payment_refs_payment
    ON public.affiliate_payment_refs (asaas_payment_id)
    WHERE asaas_payment_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_affiliate_payment_refs_subscription
    ON public.affiliate_payment_refs (asaas_subscription_id)
    WHERE asaas_subscription_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_affiliate_payment_refs_code
    ON public.affiliate_payment_refs (affiliate_code);

ALTER TABLE public.affiliate_payment_refs ENABLE ROW LEVEL SECURITY;
