-- Tornar reais Base de Conhecimento (RAG), Cobrança, Reputação e GED
ALTER TABLE public.knowledge_docs
  ADD COLUMN IF NOT EXISTS content_text TEXT;

CREATE TABLE IF NOT EXISTS public.cobranca_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  stage VARCHAR(30) NOT NULL,
  title VARCHAR(150) NOT NULL,
  days_offset INT NOT NULL DEFAULT 0,
  channel VARCHAR(30) NOT NULL DEFAULT 'whatsapp',
  message_template TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, stage)
);

CREATE TABLE IF NOT EXISTS public.cobranca_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  customer_name VARCHAR(255) NOT NULL,
  customer_phone VARCHAR(50) NOT NULL,
  payment_id VARCHAR(150),
  value NUMERIC(10, 2) NOT NULL DEFAULT 0,
  due_date VARCHAR(30),
  stage VARCHAR(30) NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'sent',
  error_message TEXT,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.reputacao_configs (
  organization_id UUID PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  business_name VARCHAR(255) NOT NULL,
  google_review_url TEXT NOT NULL DEFAULT '',
  auto_send_after_appointment BOOLEAN NOT NULL DEFAULT true,
  min_rating_for_google INT NOT NULL DEFAULT 4,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.reputacao_feedbacks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  customer_name VARCHAR(255) NOT NULL,
  customer_phone VARCHAR(50) NOT NULL DEFAULT '',
  rating INT NOT NULL DEFAULT 5,
  comment TEXT NOT NULL DEFAULT '',
  status VARCHAR(30) NOT NULL DEFAULT 'recebido',
  ai_reply TEXT,
  replied_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.ged_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  title VARCHAR(255) NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  category VARCHAR(50) NOT NULL DEFAULT 'outro',
  file_size VARCHAR(50) NOT NULL DEFAULT '0 KB',
  mime_type VARCHAR(100),
  content_base64 TEXT,
  ocr_extracted_text TEXT,
  expires_at DATE,
  status VARCHAR(30) NOT NULL DEFAULT 'valido',
  whatsapp_synced BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
