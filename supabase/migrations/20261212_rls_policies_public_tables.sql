-- Migracao versionada (ETAPA 30 - V1): Politicas RLS em todas as tabelas do schema public.
--
-- Objetivo: defesa em profundidade para o isolamento multi-tenant. Tabelas com
-- organization_id recebem politica que restringe linhas às organizacoes das quais
-- o usuario da sessao e membro (auth.uid(), estabelecido pelo backend a partir da
-- sessao validada, nunca da entrada do cliente). Super admins acessam todas as
-- organizacoes. Tabelas internas/globais recebem RLS habilitado sem politica de
-- usuario (acesso direto negado, fail-closed).
--
-- Politicas sao restritas por organizacao/identidade; nunca abrem acesso a todas as linhas.
-- Operacoes internas do backend conectam como proprietario das tabelas e contornam
-- o RLS, portanto nao sao afetadas.
--
-- Reversivel: cada CREATE POLICY tem DROP POLICY IF EXISTS anterior. Reaplicar
-- esta migracao e seguro (idempotente). Para reverter, executar os DROP POLICY
-- correspondentes e ALTER TABLE ... DISABLE ROW LEVEL SECURITY nas tabelas alvo.

-- 1. Funcoes auxiliares (idempotentes via CREATE OR REPLACE).
CREATE OR REPLACE FUNCTION public.is_super_admin() RETURNS boolean
LANGUAGE sql STABLE AS $$
    SELECT EXISTS (
        SELECT 1 FROM auth.users u
        WHERE u.id = auth.uid() AND u.role = 'super_admin'
    );
$$;

CREATE OR REPLACE FUNCTION public.org_visible(organization_id uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
    SELECT organization_id IN (
        SELECT om.organization_id
        FROM public.organization_members om
        WHERE om.user_id = auth.uid()
    ) OR public.is_super_admin();
$$;

-- 2. Habilitar RLS em todas as tabelas multi-tenant do schema public.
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

-- 3. Politicas de isolamento por organização (tabelas com organization_id).
DO $$
DECLARE
  tbl text;
  tenant_column text;
BEGIN
  FOR tbl IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename IN (
        'organizations','leads','chat_messages','appointments','services',
        'knowledge_docs','ai_configurations','professionals','service_packages',
        'products','product_sales','debt_records','commissions',
        'agillex_checkout_intents','hosting_accounts','evolution_api_instances'
      )
  LOOP
    -- organizations identifica o tenant pela própria PK; as demais tabelas
    -- carregam organization_id como FK.
    tenant_column := CASE WHEN tbl = 'organizations' THEN 'id' ELSE 'organization_id' END;
    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON public.%I; CREATE POLICY %I ON public.%I FOR ALL USING (public.org_visible(%I)) WITH CHECK (public.org_visible(%I))',
      'rls_org_isolation', tbl, 'rls_org_isolation', tbl, tenant_column, tenant_column
    );
  END LOOP;
END $$;

-- 4. organization_members: usuario enxerga suas proprioas associacoes (sem recursao).
ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "rls_members_own" ON public.organization_members;
CREATE POLICY "rls_members_own"
ON public.organization_members
FOR SELECT
USING (user_id = auth.uid() OR public.is_super_admin());

-- 5. Tabelas internas/globais: RLS habilitado, SEM politica de usuario (fail-closed).
ALTER TABLE public.n8n_api_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asaas_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asaas_webhook_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_webhook_events ENABLE ROW LEVEL SECURITY;

-- 6. Tabelas vinculadas indiretamente (profissional/servico).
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

-- debt_payments não possui organization_id: o tenant é obtido pelo debt_record.
ALTER TABLE public.debt_payments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "rls_debt_payments" ON public.debt_payments;
CREATE POLICY "rls_debt_payments"
ON public.debt_payments
FOR ALL
USING (
  debt_id IN (
    SELECT d.id FROM public.debt_records d WHERE public.org_visible(d.organization_id)
  )
)
WITH CHECK (
  debt_id IN (
    SELECT d.id FROM public.debt_records d WHERE public.org_visible(d.organization_id)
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

-- Comentario: auth.uid() depende de app.current_user_email, definido pelo backend
-- a partir da sessao validada (src/lib/db.ts: withTransaction/query com contexto
-- de sessao). O backend conecta como proprietario das tabelas e nao e afetado pelo RLS.
