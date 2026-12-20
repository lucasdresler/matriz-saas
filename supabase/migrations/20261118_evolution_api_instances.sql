-- Migracao versionada (ETAPA 8): instancias da Evolution API vinculadas a organizacoes
-- e tabela de idempotencia de webhooks WhatsApp.
--
-- Substitui a resolucao de organizacao via `SELECT id FROM organizations LIMIT 1`
-- e o fallback de UUID hardcoded pela associacao inequivoca instancia -> organizacao.
--
-- Credenciais de webhook sao armazenadas como hash scrypt (salt + derivado),
-- nunca em texto plano. Instancia nao configurada = falha fechada (503).

-- Tabela de instancias da Evolution API por organizacao.
-- Cada instancia possui uma credencial de webhook propria, vinculada a exatamente
-- uma organizacao. A resolucao do tenant no webhook WhatsApp e feita por meio
-- desta tabela, nunca pelo corpo da requisição.
CREATE TABLE IF NOT EXISTS public.evolution_api_instances (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    instance_name VARCHAR(255) NOT NULL UNIQUE,
    webhook_key_hash TEXT NOT NULL,
    active BOOLEAN NOT NULL DEFAULT true,
    revoked_at TIMESTAMP WITH TIME ZONE,
    last_used_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_evolution_api_instances_instance_name
    ON public.evolution_api_instances(instance_name);

CREATE INDEX IF NOT EXISTS idx_evolution_api_instances_organization_id
    ON public.evolution_api_instances(organization_id);

CREATE INDEX IF NOT EXISTS idx_evolution_api_instances_active
    ON public.evolution_api_instances(active, revoked_at)
    WHERE active = true AND revoked_at IS NULL;

-- Tabela de idempotencia de eventos do webhook WhatsApp.
-- Maquina de estados: received -> processing -> processed | failed
-- Garante que o mesmo evento (event_id) nao produza efeitos duplicados.
CREATE TABLE IF NOT EXISTS public.whatsapp_webhook_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id VARCHAR(255) NOT NULL UNIQUE,
    instance_name VARCHAR(255) NOT NULL,
    event_type VARCHAR(100) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'received',
    processing_attempt INT NOT NULL DEFAULT 0,
    processed_at TIMESTAMP WITH TIME ZONE,
    payload JSONB
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_whatsapp_webhook_events_event_id
    ON public.whatsapp_webhook_events(event_id);

CREATE INDEX IF NOT EXISTS idx_whatsapp_webhook_events_status
    ON public.whatsapp_webhook_events(status)
    WHERE status IN ('received', 'failed');

-- Comentario: nao inserir segredos reais nesta migration.
-- Uma instancia deve ser cadastrada por organizacao (webhook_key_hash gerado
-- com scrypt) antes de receber webhooks da Evolution API.
