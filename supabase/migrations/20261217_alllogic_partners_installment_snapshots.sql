-- AllLogic Partners v1.1 — snapshots imutáveis por cobrança/parcela.
-- Aditiva. Não altera referências históricas nem ativa o processamento financeiro v2.
-- A gravação deverá ocorrer na mesma transação que insere o efeito no Transactional Outbox.

CREATE TABLE IF NOT EXISTS public.affiliate_payment_installment_snapshots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    asaas_payment_id VARCHAR(100) NOT NULL UNIQUE,
    asaas_subscription_id VARCHAR(100),
    asaas_event_id VARCHAR(255) NOT NULL,
    affiliate_code VARCHAR(32) NOT NULL,
    plan_id VARCHAR(100) NOT NULL,
    category VARCHAR(20) NOT NULL,
    billing_cycle VARCHAR(10) NOT NULL,
    currency VARCHAR(3) NOT NULL DEFAULT 'BRL',
    original_amount NUMERIC(14,2) NOT NULL,
    eligible_amount NUMERIC(14,2) NOT NULL,
    payment_amount NUMERIC(14,2) NOT NULL,
    commission_rate_bps INTEGER NOT NULL,
    source_snapshot_hash CHAR(64) NOT NULL,
    snapshot_version INTEGER NOT NULL DEFAULT 1,
    snapshot_hash CHAR(64) NOT NULL,
    pricing_snapshot JSONB NOT NULL,
    paid_at TIMESTAMPTZ NOT NULL,
    captured_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),

    CONSTRAINT affiliate_installment_category_check
      CHECK (category IN ('saas', 'hosting', 'website', 'custom')),
    CONSTRAINT affiliate_installment_cycle_check
      CHECK (billing_cycle IN ('monthly', 'yearly')),
    CONSTRAINT affiliate_installment_currency_check
      CHECK (currency = 'BRL'),
    CONSTRAINT affiliate_installment_amounts_check
      CHECK (
        original_amount > 0 AND eligible_amount > 0
        AND eligible_amount <= original_amount
        AND payment_amount > 0
        AND payment_amount = original_amount
      ),
    CONSTRAINT affiliate_installment_rate_check
      CHECK (commission_rate_bps BETWEEN 0 AND 10000),
    CONSTRAINT affiliate_installment_hashes_check
      CHECK (
        source_snapshot_hash ~ '^[a-f0-9]{64}$'
        AND snapshot_hash ~ '^[a-f0-9]{64}$'
        AND snapshot_version = 1
      )
);

CREATE INDEX IF NOT EXISTS idx_affiliate_installment_subscription
  ON public.affiliate_payment_installment_snapshots (asaas_subscription_id, paid_at DESC)
  WHERE asaas_subscription_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_affiliate_installment_affiliate_paid
  ON public.affiliate_payment_installment_snapshots (affiliate_code, paid_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_affiliate_installment_snapshot_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'snapshot de cobrança Partners é imutável; correções devem ser lançadas como ajustes financeiros';
END;
$$;

DROP TRIGGER IF EXISTS trg_affiliate_installment_snapshot_immutable
  ON public.affiliate_payment_installment_snapshots;
CREATE TRIGGER trg_affiliate_installment_snapshot_immutable
BEFORE UPDATE OR DELETE ON public.affiliate_payment_installment_snapshots
FOR EACH ROW EXECUTE FUNCTION public.prevent_affiliate_installment_snapshot_mutation();

COMMENT ON TABLE public.affiliate_payment_installment_snapshots IS
  'Snapshot econômico imutável por cobrança Asaas; não substitui o ledger de comissões.';
