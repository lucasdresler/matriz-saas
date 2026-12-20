-- Migracao versionada (ETAPA 10 - V-1): suporte a recuperacao de eventos
-- presos em 'processing' na tabela whatsapp_webhook_events.
--
-- Adicao de colunas de rastreabilidade da reivindicacao de processamento:
--   claimed_at        horario em que o evento foi reivindicado para processamento
--   last_error        ultimo erro sanitizado (sem credenciais nem dados pessoais)
--   last_error_at     horario do ultimo erro registrado
--
-- Indice parcial para consulta eficiente de eventos com processamento abandonado.
-- Nenhuma credencial eh armazenada. Nenhuma linha existente eh alterada.

ALTER TABLE public.whatsapp_webhook_events
    ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE public.whatsapp_webhook_events
    ADD COLUMN IF NOT EXISTS last_error TEXT;

ALTER TABLE public.whatsapp_webhook_events
    ADD COLUMN IF NOT EXISTS last_error_at TIMESTAMP WITH TIME ZONE;

CREATE INDEX IF NOT EXISTS idx_whatsapp_webhook_events_processing_claimed
    ON public.whatsapp_webhook_events(status, claimed_at)
    WHERE status = 'processing';

-- Comentario: claimed_at e preenchido no momento da reivindicacao (status
-- 'received'/'failed' -> 'processing') e limpo quando o evento sai de
-- 'processing' (para 'received', 'processed' ou 'failed').
