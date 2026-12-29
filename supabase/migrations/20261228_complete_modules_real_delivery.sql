-- Migracao versionada: Fechamento funcional completo dos modulos Agillex
-- Atende (Gemini + Evolution QR), Agenda (cron lembretes + feed/OAuth Google),
-- Cobranca (subcontas Asaas + faturas + regua automatica),
-- Reputacao (pesquisa pos-atendimento + pagina publica NPS) e
-- GED (storage em volume + OCR + alertas + assinatura eletronica).

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS calendar_feed_token VARCHAR(120),
  ADD COLUMN IF NOT EXISTS google_calendar_refresh_token_enc TEXT,
  ADD COLUMN IF NOT EXISTS google_calendar_email VARCHAR(255),
  ADD COLUMN IF NOT EXISTS google_calendar_id VARCHAR(255);

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS reminder_24h_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reminder_2h_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reputation_survey_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS google_event_id VARCHAR(255);

ALTER TABLE public.reputacao_configs
  ADD COLUMN IF NOT EXISTS city VARCHAR(150) NOT NULL DEFAULT 'São Paulo e Região',
  ADD COLUMN IF NOT EXISTS delay_hours INT NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS auto_ai_reply BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE public.reputacao_feedbacks
  ADD COLUMN IF NOT EXISTS appointment_id UUID,
  ADD COLUMN IF NOT EXISTS survey_token VARCHAR(120) UNIQUE,
  ADD COLUMN IF NOT EXISTS service_name VARCHAR(255),
  ADD COLUMN IF NOT EXISTS google_review_clicked BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.ged_documents
  ADD COLUMN IF NOT EXISTS storage_path TEXT,
  ADD COLUMN IF NOT EXISTS size_bytes BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sha256_hash VARCHAR(64),
  ADD COLUMN IF NOT EXISTS alert_30d_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS alert_15d_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS alert_5d_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS source_lead_id UUID;

CREATE TABLE IF NOT EXISTS public.organization_asaas_accounts (
  organization_id UUID PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  asaas_account_id VARCHAR(150),
  wallet_id VARCHAR(150),
  api_key_encrypted TEXT NOT NULL,
  webhook_auth_token_hash TEXT,
  account_status VARCHAR(50) NOT NULL DEFAULT 'active',
  person_type VARCHAR(20),
  cpf_cnpj VARCHAR(30),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.cobranca_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  asaas_payment_id VARCHAR(150),
  customer_name VARCHAR(255) NOT NULL,
  customer_phone VARCHAR(50) NOT NULL,
  customer_cpf_cnpj VARCHAR(30),
  customer_email VARCHAR(255),
  description VARCHAR(500) NOT NULL DEFAULT 'Serviço',
  amount NUMERIC(10, 2) NOT NULL,
  due_date DATE NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'pending',
  pix_copia_cola TEXT,
  pix_qr_base64 TEXT,
  invoice_url TEXT,
  preventivo_sent_at TIMESTAMPTZ,
  vencimento_sent_at TIMESTAMPTZ,
  atraso_sent_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cobranca_invoices_org_status_due
  ON public.cobranca_invoices(organization_id, status, due_date);

CREATE UNIQUE INDEX IF NOT EXISTS idx_cobranca_invoices_asaas_payment_id
  ON public.cobranca_invoices(asaas_payment_id)
  WHERE asaas_payment_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.ged_signature_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES public.ged_documents(id) ON DELETE CASCADE,
  signer_name VARCHAR(255) NOT NULL,
  signer_phone VARCHAR(50) NOT NULL,
  signer_email VARCHAR(255),
  signer_cpf_cnpj VARCHAR(30),
  token VARCHAR(120) NOT NULL UNIQUE,
  status VARCHAR(30) NOT NULL DEFAULT 'pending',
  document_sha256 VARCHAR(64) NOT NULL,
  signature_hash VARCHAR(64),
  signed_ip VARCHAR(100),
  signed_user_agent TEXT,
  signed_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ged_signature_requests_doc
  ON public.ged_signature_requests(document_id, created_at DESC);

ALTER TABLE public.organization_asaas_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cobranca_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ged_signature_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "rls_org_isolation" ON public.organization_asaas_accounts;
CREATE POLICY "rls_org_isolation" ON public.organization_asaas_accounts
  FOR ALL USING (public.org_visible(organization_id)) WITH CHECK (public.org_visible(organization_id));

DROP POLICY IF EXISTS "rls_org_isolation" ON public.cobranca_invoices;
CREATE POLICY "rls_org_isolation" ON public.cobranca_invoices
  FOR ALL USING (public.org_visible(organization_id)) WITH CHECK (public.org_visible(organization_id));

DROP POLICY IF EXISTS "rls_org_isolation" ON public.ged_signature_requests;
CREATE POLICY "rls_org_isolation" ON public.ged_signature_requests
  FOR ALL USING (public.org_visible(organization_id)) WITH CHECK (public.org_visible(organization_id));
