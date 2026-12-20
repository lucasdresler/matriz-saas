-- =========================================================================
-- MATRIZ OS - SCHEMA SQL MULTI-TENANT (SUPABASE / POSTGRESQL)
-- Suporte completo a:
-- 1. Uso Próprio (Workspace Matriz)
-- 2. Agência / Clientes de Consultoria (Múltiplas Organizações com isolamento)
-- 3. SaaS (Assinaturas, limites de plano e multi-instâncias de WhatsApp)
-- =========================================================================

-- 1. EXTENSÕES NECESSÁRIAS
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- COMPATIBILIDADE POSTGRESQL & EVOLUTION API
CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS evolution;

CREATE TABLE IF NOT EXISTS auth.users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) UNIQUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE auth.users
    ADD COLUMN IF NOT EXISTS password_hash TEXT,
    ADD COLUMN IF NOT EXISTS name VARCHAR(255),
    ADD COLUMN IF NOT EXISTS role VARCHAR(50) DEFAULT 'member',
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now());

CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID AS $$
    SELECT id FROM auth.users WHERE email = current_setting('app.current_user_email', true);
$$ LANGUAGE SQL STABLE;

-- 2. TABELA DE ORGANIZAÇÕES / WORKSPACES (MULTI-TENANT)
CREATE TABLE IF NOT EXISTS public.organizations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    slug VARCHAR(100) UNIQUE NOT NULL,
    category VARCHAR(100),
    plan VARCHAR(50) DEFAULT 'Starter', -- 'Starter', 'Pro', 'Agência VIP'
    whatsapp_phone VARCHAR(50),
    whatsapp_status VARCHAR(50) DEFAULT 'disconnected', -- 'connected', 'qr_ready', 'disconnected'
    ai_active BOOLEAN DEFAULT true,
    max_whatsapp_instances INT DEFAULT 1,
    max_monthly_leads INT DEFAULT 500,
    enabled_modules TEXT[] DEFAULT NULL,
    affiliate_code VARCHAR(32),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 3. TABELA DE USUÁRIOS / MEMBROS POR ORGANIZAÇÃO
CREATE TABLE IF NOT EXISTS public.organization_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role VARCHAR(50) DEFAULT 'member', -- 'owner', 'admin', 'attendant'
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    UNIQUE(organization_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.agillex_checkout_intents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    asaas_customer_id VARCHAR(100) NOT NULL,
    asaas_subscription_id VARCHAR(100) UNIQUE,
    plan_id VARCHAR(100) NOT NULL,
    billing_cycle VARCHAR(10) NOT NULL CHECK (billing_cycle IN ('monthly', 'yearly')),
    affiliate_code VARCHAR(32),
    status VARCHAR(20) NOT NULL DEFAULT 'creating'
        CHECK (status IN ('creating', 'pending', 'active', 'failed')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    activated_at TIMESTAMP WITH TIME ZONE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_agillex_checkout_intents_one_pending_per_org
    ON public.agillex_checkout_intents (organization_id)
    WHERE status IN ('creating', 'pending');

CREATE TABLE IF NOT EXISTS public.affiliate_payment_refs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    affiliate_code VARCHAR(32) NOT NULL,
    plan_id VARCHAR(100) NOT NULL,
    category VARCHAR(30) NOT NULL CHECK (category IN ('saas', 'hosting', 'website', 'custom')),
    billing_cycle VARCHAR(10) NOT NULL CHECK (billing_cycle IN ('monthly', 'yearly')),
    asaas_payment_id VARCHAR(100),
    asaas_subscription_id VARCHAR(100),
    manual_lead_protocol VARCHAR(32),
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

-- 4. TABELA DE LEADS (CRM KANBAN)
CREATE TABLE IF NOT EXISTS public.leads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    phone VARCHAR(50) NOT NULL,
    whatsapp VARCHAR(50),
    email VARCHAR(255),
    avatar_url TEXT,
    status VARCHAR(50) DEFAULT 'novo', -- 'novo', 'em_atendimento', 'aguardando_followup', 'agendado', 'concluido', 'perdido'
    tags TEXT[] DEFAULT ARRAY[]::TEXT[],
    service_interest TEXT,
    last_message TEXT,
    last_message_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
    ai_paused BOOLEAN DEFAULT false,
    unread_count INT DEFAULT 0,
    estimated_value NUMERIC(10, 2) DEFAULT 0.00,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 5. TABELA DE MENSAGENS DO WHATSAPP (HISTÓRICO COMPLETO)
CREATE TABLE IF NOT EXISTS public.chat_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
    sender VARCHAR(50) NOT NULL, -- 'lead', 'ai', 'human'
    content TEXT NOT NULL,
    message_type VARCHAR(50) DEFAULT 'text', -- 'text', 'audio', 'image', 'document', 'appointment'
    media_url TEXT,
    status VARCHAR(50) DEFAULT 'sent', -- 'sent', 'delivered', 'read'
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 6. TABELA DE AGENDAMENTOS
CREATE TABLE IF NOT EXISTS public.appointments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
    service_name VARCHAR(255) NOT NULL,
    appointment_date DATE NOT NULL,
    appointment_time TIME NOT NULL,
    duration_minutes INT DEFAULT 45,
    status VARCHAR(50) DEFAULT 'confirmed', -- 'confirmed', 'pending', 'canceled', 'completed'
    google_event_id VARCHAR(255),
    google_synced BOOLEAN DEFAULT false,
    location TEXT,
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 7. TABELA DE CATÁLOGO DE SERVIÇOS
CREATE TABLE IF NOT EXISTS public.services (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    price NUMERIC(10, 2) NOT NULL,
    duration_minutes INT DEFAULT 30,
    description TEXT,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 8. TABELA DE BASE DE CONHECIMENTO (RAG)
CREATE TABLE IF NOT EXISTS public.knowledge_docs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    title VARCHAR(255) NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    file_path TEXT,
    file_size VARCHAR(50),
    chunks_count INT DEFAULT 0,
    status VARCHAR(50) DEFAULT 'indexed', -- 'indexed', 'processing', 'error'
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 9. TABELA DE CONFIGURAÇÕES DE IA POR WORKSPACE
CREATE TABLE IF NOT EXISTS public.ai_configurations (
    organization_id UUID PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
    system_prompt TEXT DEFAULT 'Você é um assistente virtual humanizado e prestativo.',
    tone_of_voice VARCHAR(50) DEFAULT 'amigável_profissional',
    business_hours JSONB DEFAULT '{"start": "08:00", "end": "18:00", "days": [1,2,3,4,5]}'::JSONB,
    followup_delay_minutes INT DEFAULT 120,
    human_handoff_keywords TEXT[] DEFAULT ARRAY['humano', 'falar com atendente', 'reclamação', 'falar com pessoa']::TEXT[],
    voice_reply_enabled BOOLEAN DEFAULT false,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 10. ÍNDICES DE PERFORMANCE
CREATE INDEX IF NOT EXISTS idx_leads_org ON public.leads(organization_id);
CREATE INDEX IF NOT EXISTS idx_leads_status ON public.leads(status);
CREATE INDEX IF NOT EXISTS idx_chat_messages_lead ON public.chat_messages(lead_id);
CREATE INDEX IF NOT EXISTS idx_appointments_org ON public.appointments(organization_id);
CREATE INDEX IF NOT EXISTS idx_appointments_date ON public.appointments(appointment_date);

-- 11. POLÍTICAS DE ROW LEVEL SECURITY (RLS) - ISOLAMENTO TOTAL ENTRE EMPRESAS
--
-- Regras aplicadas a todas as tabelas do schema public:
--  - Tabelas com dados de organização (organization_id): membros da organização
--    acessam apenas linhas da(s) organização(ões) das quais fazem parte, resolvidas
--    por auth.uid() (identidade estabelecida em app.current_user_email pelo backend,
--    nunca por entrada do cliente). Super admins (auth.users.role = 'super_admin')
--    acessam todas as organizações.
--  - Tabelas internas/globais sem organization_id (ex.: organization_members,
--    n8n_api_credentials, eventos de webhook, outbox): RLS habilitado SEM política
--    de usuário, de modo que acesso direto é negado (fail-closed). Operações
--    internas do backend conectam como proprietário das tabelas e contornam o RLS,
--    portanto não são afetadas.
--  - Politicas sao restritas por organizacao/identidade; nunca usam
--    comparacao vazia que libere todas as linhas.

-- Função auxiliar: verifica se o usuário da sessão é super_admin.
CREATE OR REPLACE FUNCTION public.is_super_admin() RETURNS boolean
LANGUAGE sql STABLE AS $$
    SELECT EXISTS (
        SELECT 1 FROM auth.users u
        WHERE u.id = auth.uid() AND u.role = 'super_admin'
    );
$$;

-- Condição compartilhada: organização do usuário da sessão (ou super_admin).
CREATE OR REPLACE FUNCTION public.org_visible(organization_id uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
    SELECT organization_id IN (
        SELECT om.organization_id
        FROM public.organization_members om
        WHERE om.user_id = auth.uid()
    ) OR public.is_super_admin();
$$;

-- 11.1 Tabelas multi-tenant com coluna organization_id: políticas específicas por tabela.
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_docs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_configurations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.professionals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.debt_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.debt_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agillex_checkout_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hosting_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evolution_api_instances ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE tbl text;
BEGIN
  FOR tbl IN
    SELECT quote_ident(tablename)
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename IN (
        'organizations','leads','chat_messages','appointments','services',
        'knowledge_docs','ai_configurations','professionals','service_packages',
        'products','product_sales','debt_records','debt_payments','commissions',
        'agillex_checkout_intents','hosting_accounts','evolution_api_instances'
      )
  LOOP
    EXECUTE format($f$
      DROP POLICY IF EXISTS "rls_org_isolation" ON %s;
      CREATE POLICY "rls_org_isolation"
      ON %s
      FOR ALL
      USING (public.org_visible(organization_id))
      WITH CHECK (public.org_visible(organization_id));
    $f$, tbl, tbl);
  END LOOP;
END $$;

-- 11.2 Tabelas de associação e metadados internos.
-- organization_members: o usuário enxerga apenas suas próprias associações
-- (sem recursão: a condição filtra por user_id diretamente).
ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "rls_members_own" ON public.organization_members;
CREATE POLICY "rls_members_own"
ON public.organization_members
FOR SELECT
USING (user_id = auth.uid() OR public.is_super_admin());

-- 11.3 Tabelas internas/globais: RLS habilitado, SEM política de usuário
-- (acesso direto negado; apenas operações internas do backend, como proprietário).
ALTER TABLE public.n8n_api_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asaas_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asaas_webhook_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.affiliate_payment_refs ENABLE ROW LEVEL SECURITY;

-- 11.4 Tabelas sem organização própria (vínculo via profissional/serviço).
ALTER TABLE public.professional_availability ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "rls_professional_availability" ON public.professional_availability;
CREATE POLICY "rls_professional_availability"
ON public.professional_availability
FOR ALL
USING (
  professional_id IN (
    SELECT p.id FROM public.professionals p WHERE public.org_visible(p.organization_id)
  )
)
WITH CHECK (
  professional_id IN (
    SELECT p.id FROM public.professionals p WHERE public.org_visible(p.organization_id)
  )
);

ALTER TABLE public.professional_services ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "rls_professional_services" ON public.professional_services;
CREATE POLICY "rls_professional_services"
ON public.professional_services
FOR ALL
USING (
  professional_id IN (
    SELECT p.id FROM public.professionals p WHERE public.org_visible(p.organization_id)
  )
  OR service_id IN (
    SELECT s.id FROM public.services s WHERE public.org_visible(s.organization_id)
  )
)
WITH CHECK (
  professional_id IN (
    SELECT p.id FROM public.professionals p WHERE public.org_visible(p.organization_id)
  )
  OR service_id IN (
    SELECT s.id FROM public.services s WHERE public.org_visible(s.organization_id)
  )
);
