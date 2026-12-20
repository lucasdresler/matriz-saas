-- Migracao versionada (ETAPA 5 - P1): credenciais de integracao n8n vinculadas a organizacao.
-- Substitui a validacao por chave global (API_SECRET_KEY) por credenciais armazenadas por
-- organizacao, com hash seguro, estado ativo/revogado e rastreamento de uso.
CREATE TABLE IF NOT EXISTS public.n8n_api_credentials (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    key_hash TEXT NOT NULL,
    active BOOLEAN NOT NULL DEFAULT true,
    revoked_at TIMESTAMP WITH TIME ZONE,
    last_used_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_n8n_api_credentials_key_hash
    ON public.n8n_api_credentials(key_hash);

CREATE INDEX IF NOT EXISTS idx_n8n_api_credentials_organization_id
    ON public.n8n_api_credentials(organization_id);

CREATE INDEX IF NOT EXISTS idx_n8n_api_credentials_active
    ON public.n8n_api_credentials(active, revoked_at)
    WHERE active = true AND revoked_at IS NULL;

-- Comentario de documentos: nao inserir segredos reais nesta migration.
-- Uma credencial deve ser inserida por organizacao (key_hash gerado com scrypt)
-- antes de reativar a integracao n8n. Chave global nao e mais aceita.
