-- Recuperação de efeitos do Transactional Outbox abandonados em processing.
-- Aplicar somente após homologação isolada; não executar diretamente em produção.
CREATE INDEX IF NOT EXISTS idx_asaas_webhook_outbox_processing_claimed
    ON public.asaas_webhook_outbox(status, claimed_at)
    WHERE status = 'processing';
