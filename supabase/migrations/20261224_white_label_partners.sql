-- Migration: White Label & Parceiros/Agências (parent_partner_id, monthly_price_cents, partner_branding)
-- Data: 2026-12-24

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS parent_partner_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS monthly_price_cents INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_organizations_parent_partner_id
  ON public.organizations(parent_partner_id);

CREATE TABLE IF NOT EXISTS public.partner_branding (
  organization_id UUID PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  brand_name TEXT NOT NULL DEFAULT 'Agillex',
  brand_subtitle TEXT NOT NULL DEFAULT 'Ecossistema',
  logo_url TEXT NOT NULL DEFAULT '',
  primary_color TEXT NOT NULL DEFAULT '#1F6FFF',
  custom_domain TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.partner_branding ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS partner_branding_select_member ON public.partner_branding;
CREATE POLICY partner_branding_select_member ON public.partner_branding
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.organization_members om
      WHERE om.organization_id = partner_branding.organization_id
        AND om.user_id = auth.uid()
    )
    OR public.is_super_admin()
  );

DROP POLICY IF EXISTS partner_branding_write_member ON public.partner_branding;
CREATE POLICY partner_branding_write_member ON public.partner_branding
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.organization_members om
      WHERE om.organization_id = partner_branding.organization_id
        AND om.user_id = auth.uid()
    )
    OR public.is_super_admin()
  );
