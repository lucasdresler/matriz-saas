-- Migracao versionada (ETAPA 24): Persistencia e recuperacao do provisionamento WHM.
--
-- Cria a tabela public.hosting_accounts para registrar de forma duravel a intencao
-- e o resultado do provisionamento de contas cPanel via WHM, associadas a
-- organizacao e assinatura/pagamento Asaas.
--
-- NAO e destrutiva: apenas adiciona tabela, indices e restricoes. Nao altera
-- tabelas existentes, nao remove dados e nao executa qualquer operacao no WHM.
-- Deve ser aplicada em ambiente de homologacao antes do deploy do codigo que
-- depende dela.
--
-- Colunas:
--   id                 identificador do registro de hospedagem
--   organization_id    organizacao proprietaria (FK public.organizations)
--   asaas_subscription_id referencia de pagamento/assinatura Asaas
--   domain             dominio contratado (aponta para uma unica conta cPanel)
--   username           usuario cPanel (sapido apenas apos sucesso no WHM)
--   package            pacote WHM (sapido apenas apos sucesso no WHM)
--   server_ip          IP do servidor (sapido apenas apos sucesso no WHM)
--   cpanel_url         URL do painel cPanel (sapido apenas apos sucesso no WHM)
--   status             pending | active | failed
--   last_error         categoria generica do ultimo erro (sem credenciais/senhas)
--   created_at / updated_at
--
-- Seguranca: a senha temporária da conta cPanel NAO e persistida nesta tabela.

CREATE TABLE IF NOT EXISTS public.hosting_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    asaas_subscription_id VARCHAR(100) NOT NULL,
    domain VARCHAR(255) NOT NULL,
    username VARCHAR(100),
    package VARCHAR(100),
    server_ip VARCHAR(64),
    cpanel_url TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'active', 'failed')),
    last_error TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Unicidade global do dominio: um dominio mapeia para no maximo uma conta cPanel.
CREATE UNIQUE INDEX IF NOT EXISTS idx_hosting_accounts_domain_unique
    ON public.hosting_accounts(domain);

-- Unicidade da referencia de pagamento/assinatura Asaas.
CREATE UNIQUE INDEX IF NOT EXISTS idx_hosting_accounts_subscription_unique
    ON public.hosting_accounts(asaas_subscription_id);

-- Unicidade por organizacao + dominio para registros pendentes/ativos, permitindo
-- reprocessamento de falhas sem duplicar a conta do mesmo cliente.
CREATE UNIQUE INDEX IF NOT EXISTS idx_hosting_accounts_one_active_per_org_domain
    ON public.hosting_accounts(organization_id, domain)
    WHERE status IN ('pending', 'active');

-- Consultas por organizacao e linhas pendentes/falhas para recuperacao.
CREATE INDEX IF NOT EXISTS idx_hosting_accounts_organization
    ON public.hosting_accounts(organization_id);
CREATE INDEX IF NOT EXISTS idx_hosting_accounts_pending
    ON public.hosting_accounts(status, created_at)
    WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_hosting_accounts_failed
    ON public.hosting_accounts(status, created_at)
    WHERE status = 'failed';
