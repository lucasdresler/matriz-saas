-- Associação imutável do protocolo manual à referência do checkout.
ALTER TABLE public.affiliate_payment_refs
  ADD COLUMN IF NOT EXISTS manual_lead_protocol VARCHAR(32);
CREATE INDEX IF NOT EXISTS idx_affiliate_payment_refs_manual_lead_protocol
  ON public.affiliate_payment_refs (manual_lead_protocol)
  WHERE manual_lead_protocol IS NOT NULL;
