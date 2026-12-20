-- Migracao versionada (ETAPA 14): Transactional Outbox e recuperacao de eventos
-- Asaas presos em 'processing'.
--
-- Nao executar em produção sem homologacao. Aplicar em ordem apos as
-- migrations 20261117_asaas_webhook_events.sql e 20261119_whatsapp_webhook_events_recovery.sql.
--
-- 1. Colunas de rastreabilidade da reivindicacao de processamento em
--    asaas_webhook_events (equivalentes ao ja existente para WhatsApp):
--    claimed_at, last_error, last_error_at. Nenhuma credencial eh armazenada.
ALTER TABLE public.asaas_webhook_events
    ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE public.asaas_webhook_events
    ADD COLUMN IF NOT EXISTS last_error TEXT;

ALTER TABLE public.asaas_webhook_events
    ADD COLUMN IF NOT EXISTS last_error_at TIMESTAMP WITH TIME ZONE;

-- Indice auxiliar para consulta eficiente de eventos com processamento abandonado.
CREATE INDEX IF NOT EXISTS idx_asaas_webhook_events_processing_claimed
    ON public.asaas_webhook_events(status, claimed_at)
    WHERE status = 'processing';

-- 2. Tabela de outbox: efeitos externos (notificacao WhatsApp, provisionamento
--    WHM, ativacao de trial/upgrade) decorrentes de um evento Asaas.
--
-- As linhas sao gravadas na MESMA transacao PostgreSQL que reivindica o evento
-- Asaas (atomicidade entre a confirmacao financeira e o agendamento do efeito).
-- O worker de outbox reivindica linhas de forma concorrente e segura
-- (FOR UPDATE SKIP LOCKED), executa o efeito e marca como done/failed.
--
-- idempotency_key e uma chave ESTAVEL e unica por efeito, usada para evitar
-- duplicidade de efeitos quando o mesmo evento Asaas é reenviado (at-least-once).
CREATE TABLE IF NOT EXISTS public.asaas_webhook_outbox (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    asaas_event_id VARCHAR(255) NOT NULL,
    effect_type VARCHAR(100) NOT NULL,
    idempotency_key VARCHAR(255) NOT NULL UNIQUE,
    payload JSONB NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    attempts INT NOT NULL DEFAULT 0,
    max_attempts INT NOT NULL DEFAULT 5,
    last_error TEXT,
    last_error_at TIMESTAMP WITH TIME ZONE,
    claimed_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT timezone('utc'::text, now()),
    processed_at TIMESTAMP WITH TIME ZONE,

    CONSTRAINT fk_asaas_webhook_outbox_event
        FOREIGN KEY (asaas_event_id) REFERENCES public.asaas_webhook_events(event_id)
);

CREATE INDEX IF NOT EXISTS idx_asaas_webhook_outbox_pending
    ON public.asaas_webhook_outbox(status, created_at)
    WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_asaas_webhook_outbox_event
    ON public.asaas_webhook_outbox(asaas_event_id);

CREATE INDEX IF NOT EXISTS idx_asaas_webhook_outbox_idempotency
    ON public.asaas_webhook_outbox(idempotency_key);

-- Comentario: status pode ser pending | processing | done | failed.
-- 'failed' apos exceder max_attempts = falha permanente (requer intervencao manual).
-- last_error armazena apenas categoria generica do erro (sem credenciais nem dados pessoais).
