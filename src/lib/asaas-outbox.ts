/**
 * Transactional Outbox para efeitos externos decorrentes de eventos Asaas.
 *
 * Padrao: a gravacao da alteracao financeira (evento asaas_webhook_events) e
 * dos registros de outbox ocorre NA MESMA transacao PostgreSQL, iniciada pelo
 * webhook (src/app/api/webhooks/asaas/route.ts). Assim o evento e persistido e
 * o efeito externo e agendado atomicamente, e a aplicação responde HTTP 200
 * rapidamente ao Asaas sem manter chamada HTTP externa dentro da transacao.
 *
 * O worker de outbox (src/lib/workers/asaas-outbox-worker.ts) reivindica
 * linhas 'pending' de forma concorrente e segura (FOR UPDATE SKIP LOCKED),
 * recupera claims abandonados há mais de 30 minutos respeitando max_attempts,
 * executa o efeito e marca como 'done' ou 'failed'. Cada efeito possui uma
 * idempotency_key estavel e unica, evitando duplicidade quando o mesmo evento
 * Asaas é reenviado (delivery at-least-once).
 *
 * Nao existe garantia de exactly-once para uma chamada HTTP externa que falha
 * depois de o destinatário executar a operação e antes de a resposta chegar.
 * Esse risco residual e mitigado pela idempotency_key quando o serviço externo
 * a oferece e por reconciliacao quando nao oferece.
 */

import { query } from '@/lib/db';

export type OutboxStatus = 'pending' | 'processing' | 'done' | 'failed';

export interface OutboxRow {
  id: string;
  asaas_event_id: string;
  effect_type: string;
  idempotency_key: string;
  payload: any;
  status: OutboxStatus;
  attempts: number;
  max_attempts: number;
}

export interface OutboxEntry {
  asaas_event_id: string;
  effect_type: string;
  idempotency_key: string;
  payload: Record<string, unknown>;
}

/**
 * Insere os registros de outbox na transacao aberta do webhook.
 * Usa ON CONFLICT (idempotency_key) DO NOTHING para garantir que o mesmo
 * efeito nunca seja agendado duas vezes, mesmo sob reenvio do evento Asaas.
 */
export async function insertOutboxEntries(
  client: { query: (text: string, params?: any[]) => Promise<any> },
  entries: OutboxEntry[]
): Promise<number> {
  let inserted = 0;
  for (const entry of entries) {
    const result = await client.query(
      `INSERT INTO public.asaas_webhook_outbox
       (asaas_event_id, effect_type, idempotency_key, payload, status)
       VALUES ($1, $2, $3, $4, 'pending')
       ON CONFLICT (idempotency_key) DO NOTHING;`,
      [entry.asaas_event_id, entry.effect_type, entry.idempotency_key, JSON.stringify(entry.payload ?? {})]
    );
    inserted += Number(result.rowCount || 0);
  }
  return inserted;
}

/**
 * Reivindica linhas de outbox pendentes de forma concorrente e segura.
 * Usa FOR UPDATE SKIP LOCKED para que workers concorrentes nunca processem
 * a mesma linha simultaneamente. Marca as linhas como 'processing' e
 * incrementa attempts.
 */
export async function claimPendingOutboxRows(limit = 20): Promise<OutboxRow[]> {
  // Recupera somente claims antigos: processos ativos têm até 30 minutos para
  // concluir. Ao atingir max_attempts, a linha vai para failed sem reexecução.
  await query(
    `UPDATE public.asaas_webhook_outbox
     SET status = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'pending' END,
         claimed_at = NULL,
         last_error = 'worker_interrupted',
         last_error_at = timezone('utc'::text, now())
     WHERE status = 'processing'
       AND claimed_at < timezone('utc'::text, now()) - INTERVAL '30 minutes';`
  );

  const safeLimit = Number.isFinite(limit) && limit >= 0 ? Math.floor(limit) : 20;
  const res = await query(
    `WITH claimed AS MATERIALIZED (
       SELECT id
       FROM public.asaas_webhook_outbox
       WHERE status = 'pending'
       ORDER BY created_at ASC, id ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE public.asaas_webhook_outbox o
     SET status = 'processing',
         claimed_at = timezone('utc'::text, now()),
         attempts = o.attempts + 1
     FROM claimed c
     WHERE o.id = c.id
     RETURNING o.id, o.asaas_event_id, o.effect_type, o.idempotency_key, o.payload, o.status, o.attempts, o.max_attempts;`,
    [safeLimit]
  );
  return res.rows.map((row: any) => ({
    id: row.id,
    asaas_event_id: row.asaas_event_id,
    effect_type: row.effect_type,
    idempotency_key: row.idempotency_key,
    payload: row.payload,
    status: row.status as OutboxStatus,
    attempts: Number(row.attempts ?? 0),
    max_attempts: Number(row.max_attempts ?? 5),
  }));
}

/**
 * Marca um efeito externo como concluído ('done'). Só altera se ainda estiver
 * em 'processing', evitando sobreposição de workers.
 * Nao marca como concluído antes da confirmação do resultado: chamar apenas
 * após o efeito externo ter sido executado com sucesso.
 */
export async function markOutboxDone(id: string): Promise<void> {
  await query(
    `UPDATE public.asaas_webhook_outbox
     SET status = 'done',
         processed_at = timezone('utc'::text, now()),
         claimed_at = NULL
     WHERE id = $1 AND status = 'processing';`,
    [id]
  );
}

/**
 * Registra falha na execucao de um efeito externo.
 *
 * Se o numero de tentativas (attempts, incrementado na reivindicacao) já
 * excedeu max_attempts, marca como 'failed' (falha permanente, requer
 * intervencao manual). Caso contrário, retorna para 'pending' para nova
 * tentativa no próximo ciclo, registrando apenas a categoria generica do erro
 * (sem credenciais nem dados pessoais).
 *
 * Retorna 'retry' quando o efeito sera reintentado e 'permanent' quando a
 * falha é permanente.
 */
export async function markOutboxFailure(
  id: string,
  error: Error | unknown,
  defaultMaxAttempts = 5
): Promise<'retry' | 'permanent'> {
  const errorCategory = categorizeError(error);

  // A integração do afiliado pode ser configurada depois da primeira cobrança.
  // Ausência temporária de URL/segredo não pode consumir o limite de tentativas
  // nem transformar uma comissão válida em falha permanente.
  const message = error instanceof Error ? error.message : '';
  if (message.includes('Partners financial v2 is paused by feature flag.')) {
    await query(
      `UPDATE public.asaas_webhook_outbox
       SET status = 'pending', attempts = GREATEST(attempts - 1, 0),
           last_error = 'partners_financial_v2_paused',
           last_error_at = timezone('utc'::text, now()), claimed_at = NULL
       WHERE id = $1 AND status = 'processing';`,
      [id]
    );
    return 'retry';
  }

  if (message.includes('Variável de ambiente obrigatória não definida: ALLLOGIC_PARTNERS_WEBHOOK_') || message.includes('Variável de ambiente obrigatória não definida: ALLLOGIC_PARTNERS_LEAD_CONVERSION_')) {
    await query(
      `UPDATE public.asaas_webhook_outbox
       SET status = 'pending', attempts = GREATEST(attempts - 1, 0),
           last_error = 'partners_configuration_missing',
           last_error_at = timezone('utc'::text, now()), claimed_at = NULL
       WHERE id = $1 AND status = 'processing';`,
      [id]
    );
    return 'retry';
  }

  const rowRes = await query(
    `SELECT attempts, max_attempts FROM public.asaas_webhook_outbox WHERE id = $1;`,
    [id]
  );
  const row = rowRes.rows[0];
  if (!row) return 'permanent';

  const attempts = Number(row.attempts ?? 0);
  const maxAttempts = Number(row.max_attempts ?? defaultMaxAttempts);

  if (attempts >= maxAttempts) {
    await query(
      `UPDATE public.asaas_webhook_outbox
       SET status = 'failed',
           last_error = $1,
           last_error_at = timezone('utc'::text, now()),
           claimed_at = NULL
       WHERE id = $2;`,
      [errorCategory, id]
    );
    return 'permanent';
  }

  await query(
    `UPDATE public.asaas_webhook_outbox
     SET status = 'pending',
         claimed_at = NULL,
         last_error = $1,
         last_error_at = timezone('utc'::text, now())
     WHERE id = $2 AND status = 'processing';`,
    [errorCategory, id]
  );
  return 'retry';
}

/**
 * Reduz um erro a uma categoria generica para logs e rastreabilidade.
 * Nunca expõe a mensagem original (poderia conter SQL ou detalhes internos).
 */
function categorizeError(error: Error | unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = String((error as { code: unknown }).code);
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
