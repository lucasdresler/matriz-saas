/**
 * Recuperacao segura de eventos do webhook WhatsApp presos em 'processing'.
 *
 * Um evento fica em 'processing' quando o processo e interrompido entre a
 * reivindicacao (received/failed -> processing) e o termino da transacao.
 * Como a reivindicacao e o processamento ocorrem na mesma transacao, um
 * crash do Node desfaz a transacao e o evento volta a 'received'; este
 * mecanismo e uma defesa em profundidade para o caso residual em que o
 * evento permanece travado (ex. worker morto apos commit parcial em
 * versoes futuras ou intervencao manual no banco).
 *
 * Regras de seguranca:
 * - So eventos com 'processing' mais antigos que o TTL configurado sao
 *   redefinidos (nunca um UPDATE indiscriminado de todos os 'processing').
 * - O UPDATE usa bloqueio de linha implicitamente; com SKIP LOCKED, dois
 *   workers que executarem essa rotina simultaneamente nunca recuperam o
 *   mesmo evento (linhas travas por outra transacao sao puladas).
 * - Eventos que ja excederam o limite de tentativas sao marcados como
 *   'failed' (falha permanente, requer intervencao manual) e nao sao
 *   reenviados para processamento automatico.
 * - Nenhuma credencial, segredo ou dado pessoal e gravado em last_error.
 */

import { query } from '@/lib/db';
import { optionalEnv } from '@/lib/env';

const DEFAULT_TTL_SECONDS = 300; // 5 minutos
const DEFAULT_MAX_ATTEMPTS = 5;

interface ParsedConfig {
  ttlSeconds: number;
  maxAttempts: number;
}

function parseConfig(): ParsedConfig {
  const ttlRaw = optionalEnv('WEBHOOK_EVENT_CLAIM_TTL_SECONDS');
  const ttlSeconds = ttlRaw ? Number.parseInt(ttlRaw, 10) : DEFAULT_TTL_SECONDS;
  const attemptsRaw = optionalEnv('WEBHOOK_EVENT_MAX_ATTEMPTS');
  const maxAttempts = attemptsRaw ? Number.parseInt(attemptsRaw, 10) : DEFAULT_MAX_ATTEMPTS;

  return {
    ttlSeconds: Number.isFinite(ttlSeconds) && ttlSeconds > 0 ? ttlSeconds : DEFAULT_TTL_SECONDS,
    maxAttempts: Number.isFinite(maxAttempts) && maxAttempts > 0 ? maxAttempts : DEFAULT_MAX_ATTEMPTS,
  };
}

export interface RecoveredEvent {
  id: string;
  event_id: string;
  instance_name: string;
}

export interface FailedEvent {
  id: string;
  event_id: string;
  instance_name: string;
  processing_attempt: number;
}

/**
 * Redefine para 'received' os eventos em 'processing' abandonados (mais
 * antigos que o TTL) que ainda nao excederam o limite de tentativas, de modo
 * que fiquem elegíveis a reprocessamento em um reenvio.
 *
 * Marca como 'failed' (falha permanente) os eventos abandonados que ja
 * excederam o limite de tentativas, registrando apenas um motivo generico
 * (sem credenciais nem detalhes internos).
 *
 * Retorna os eventos redefinidos para 'received'. Usa SKIP LOCKED para que
 * workers concorrentes nao recuperem o mesmo evento duas vezes.
 */
export async function recoverAbandonedWebhookEvents(): Promise<{
  recovered: RecoveredEvent[];
  failed: FailedEvent[];
}> {
  const { ttlSeconds, maxAttempts } = parseConfig();

  const claimedOlderThan = `timezone('utc'::text, now()) - ($1 || ' seconds')::interval`;

  // 1. Redefine para 'received' eventos abandonados dentro do limite de tentativas.
  const recoveredRes = await query(
    `WITH target AS MATERIALIZED (
       SELECT id
       FROM public.whatsapp_webhook_events
       WHERE status = 'processing'
         AND claimed_at IS NOT NULL
         AND claimed_at < ${claimedOlderThan}
         AND processing_attempt < $2
       FOR UPDATE SKIP LOCKED
     )
     UPDATE public.whatsapp_webhook_events e
     SET status = 'received',
         processing_attempt = e.processing_attempt + 1,
         claimed_at = NULL,
         processed_at = NULL
     FROM target t
     WHERE e.id = t.id
     RETURNING e.id, e.event_id, e.instance_name;`,
    [String(ttlSeconds), maxAttempts]
  );

  // 2. Marca como 'failed' (falha permanente) eventos abandonados que
  //    excederam o limite de tentativas. Nao sao mais recuperados automaticamente.
  const failedRes = await query(
    `WITH target AS MATERIALIZED (
       SELECT id
       FROM public.whatsapp_webhook_events
       WHERE status = 'processing'
         AND claimed_at IS NOT NULL
         AND claimed_at < ${claimedOlderThan}
         AND processing_attempt >= $2
       FOR UPDATE SKIP LOCKED
     )
     UPDATE public.whatsapp_webhook_events e
     SET status = 'failed',
         processing_attempt = e.processing_attempt + 1,
         claimed_at = NULL,
         last_error = 'processamento abandonado: limite de tentativas excedido',
         last_error_at = timezone('utc'::text, now())
     FROM target t
     WHERE e.id = t.id
     RETURNING e.id, e.event_id, e.instance_name, e.processing_attempt;`,
    [String(ttlSeconds), maxAttempts]
  );

  return {
    recovered: recoveredRes.rows.map((row: any) => ({
      id: row.id,
      event_id: row.event_id,
      instance_name: row.instance_name,
    })),
    failed: failedRes.rows.map((row: any) => ({
      id: row.id,
      event_id: row.event_id,
      instance_name: row.instance_name,
      processing_attempt: row.processing_attempt,
    })),
  };
}

/**
 * Registra um erro de processamento em um evento, sem gravar credenciais,
 * segredos, stack traces completos ou dados pessoais. Destinado a uso fora
 * da transacao principal (apos rollback), para preservar rastreabilidade.
 * Nao altera o status do evento: apos o rollback o evento volta a 'received'
 * e fica elegivel a reprocessamento em um reenvio.
 */
export async function recordProcessingError(
  eventId: string,
  error: Error | unknown
): Promise<void> {
  const errorCategory = categorizeError(error);

  await query(
    `UPDATE public.whatsapp_webhook_events
     SET last_error = $1,
         last_error_at = timezone('utc'::text, now())
     WHERE event_id = $2;`,
    [errorCategory, eventId]
  );
}

/**
 * Reduz um erro a uma categoria generica para logs e rastreabilidade.
 * Nunca expõe a mensagem original (poderia conter SQL ou detalhes internos).
 */
function categorizeError(error: Error | unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = String((error as any).code);
    if (code.startsWith('28') || code.startsWith('42P')) return 'auth';
    if (code.startsWith('57')) return 'database_unavailable';
    return 'database';
  }
  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    if (
      message.includes('econnrefused') ||
      message.includes('eai_again') ||
      message.includes('timeout') ||
      message.includes('network')
    ) {
      return 'external_unavailable';
    }
    return 'external';
  }
  return 'unknown';
}
