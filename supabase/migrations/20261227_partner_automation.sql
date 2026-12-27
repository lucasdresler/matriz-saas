-- Migration: Automação completa de Parceiros White Label (perfis PJ, faturas atacado Asaas)
-- Data: 2026-12-27

CREATE TABLE IF NOT EXISTS public.partner_profiles (
  organization_id UUID PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  company_name TEXT NOT NULL,
  trade_name TEXT NOT NULL DEFAULT '',
  cnpj TEXT NOT NULL,
  tax_regime TEXT NOT NULL DEFAULT '',
  municipal_registration TEXT NOT NULL DEFAULT '',
  legal_rep_name TEXT NOT NULL,
  legal_rep_cpf TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  business_model TEXT NOT NULL DEFAULT '',
  estimated_clients TEXT NOT NULL DEFAULT '',
  website_url TEXT NOT NULL DEFAULT '',
  postal_code TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  address_number TEXT NOT NULL DEFAULT '',
  complement TEXT NOT NULL DEFAULT '',
  neighborhood TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.partner_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  reference_month TEXT NOT NULL,
  active_clients_count INTEGER NOT NULL,
  discount_percent INTEGER NOT NULL,
  gross_cents INTEGER NOT NULL,
  discount_cents INTEGER NOT NULL,
  net_cents INTEGER NOT NULL,
  asaas_customer_id TEXT,
  asaas_payment_id TEXT,
  invoice_url TEXT,
  bank_slip_url TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_partner_invoices_org_created
  ON public.partner_invoices(partner_org_id, created_at DESC);

ALTER TABLE public.partner_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_invoices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS partner_profiles_select_member ON public.partner_profiles;
CREATE POLICY partner_profiles_select_member ON public.partner_profiles
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.organization_members om
      WHERE om.organization_id = partner_profiles.organization_id
        AND om.user_id = auth.uid()
    )
    OR public.is_super_admin()
  );

DROP POLICY IF EXISTS partner_invoices_select_member ON public.partner_invoices;
CREATE POLICY partner_invoices_select_member ON public.partner_invoices
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.organization_members om
      WHERE om.organization_id = partner_invoices.partner_org_id
        AND om.user_id = auth.uid()
    )
    OR public.is_super_admin()
  );
