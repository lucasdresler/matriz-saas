-- Migracao versionada (ETAPA 5 - P2/P7): tabela de idempotencia de webhooks Asaas.
-- Substitui a criacao dinamica em runtime por um arquivo de migration rastreavel.
-- Maquina de estados: received -> processing -> processed | failed
CREATE TABLE IF NOT EXISTS public.asaas_webhook_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id VARCHAR(255) NOT NULL UNIQUE,
    event_type VARCHAR(100) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'received',
    processing_attempt INT NOT NULL DEFAULT 0,
    processed_at TIMESTAMP WITH TIME ZONE,
    payload JSONB
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_asaas_webhook_events_event_id
    ON public.asaas_webhook_events(event_id);

CREATE INDEX IF NOT EXISTS idx_asaas_webhook_events_status
    ON public.asaas_webhook_events(status)
    WHERE status IN ('received', 'failed');
