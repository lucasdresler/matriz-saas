-- AllLogic Partners v1.1 — snapshot econômico imutável por referência Asaas.
-- Migration aditiva. Não altera registros históricos nem ativa o webhook financeiro v2.

ALTER TABLE public.affiliate_payment_refs
    ADD COLUMN IF NOT EXISTS original_amount NUMERIC(14,2),
    ADD COLUMN IF NOT EXISTS eligible_amount NUMERIC(14,2),
    ADD COLUMN IF NOT EXISTS commission_rate_bps INTEGER,
    ADD COLUMN IF NOT EXISTS currency VARCHAR(3) NOT NULL DEFAULT 'BRL',
    ADD COLUMN IF NOT EXISTS pricing_snapshot JSONB,
    ADD COLUMN IF NOT EXISTS snapshot_version INTEGER,
    ADD COLUMN IF NOT EXISTS snapshot_hash CHAR(64),
    ADD COLUMN IF NOT EXISTS snapshot_captured_at TIMESTAMPTZ;

-- Novos registros só podem ser criados com snapshot completo e consistente.
ALTER TABLE public.affiliate_payment_refs
    DROP CONSTRAINT IF EXISTS affiliate_payment_refs_snapshot_complete;
ALTER TABLE public.affiliate_payment_refs
    ADD CONSTRAINT affiliate_payment_refs_snapshot_complete CHECK (
      (snapshot_version IS NULL AND original_amount IS NULL AND eligible_amount IS NULL
       AND commission_rate_bps IS NULL AND pricing_snapshot IS NULL
       AND snapshot_hash IS NULL AND snapshot_captured_at IS NULL)
      OR
      (snapshot_version = 1 AND original_amount > 0 AND eligible_amount > 0
       AND eligible_amount <= original_amount
       AND commission_rate_bps BETWEEN 0 AND 10000
       AND currency = 'BRL' AND pricing_snapshot IS NOT NULL
       AND snapshot_hash IS NOT NULL AND snapshot_captured_at IS NOT NULL)
    );

CREATE OR REPLACE FUNCTION public.prevent_affiliate_payment_ref_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'affiliate_payment_refs é imutável; registre nova referência para nova cobrança';
END;
$$;

DROP TRIGGER IF EXISTS trg_affiliate_payment_refs_immutable ON public.affiliate_payment_refs;
CREATE TRIGGER trg_affiliate_payment_refs_immutable
BEFORE UPDATE OR DELETE ON public.affiliate_payment_refs
FOR EACH ROW EXECUTE FUNCTION public.prevent_affiliate_payment_ref_mutation();

CREATE INDEX IF NOT EXISTS idx_affiliate_payment_refs_subscription_created
    ON public.affiliate_payment_refs (asaas_subscription_id, created_at DESC)
    WHERE asaas_subscription_id IS NOT NULL;
