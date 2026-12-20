import crypto from 'crypto';

import { recoverAbandonedWebhookEvents } from '@/lib/whatsapp-webhook-recovery';
import { optionalEnv } from '@/lib/env';
import {
  registerWorkerShutdown,
  unregisterWorkerShutdown,
} from '@/lib/workers/shutdown-coordinator';

/**
 * Trabalhador de recuperacao periodica de eventos WhatsApp abandonados.
 *
 * Integra `recoverAbandonedWebhookEvents()` ao ciclo de vida do servico
 * `matriz-saas` (Next.js standalone, mesmo container do docker-compose)
 * sem criar novo serviço, novo endpoint HTTP nem novas dependências:
 *
 * - Execucao periodica automatica por timer, independente da chegada de
 *   novos webhooks.
 * - Intervalo configuravel por `WEBHOOK_RECOVERY_INTERVAL_SECONDS`
 *   (padrao 300s = 5 minutos).
 * - Mutex em memoria (`isRunning`) para nao sobrepor execucoes no mesmo
 *   processo.
 * - `SKIP LOCKED` no banco (via recoverAbandonedWebhookEvents) impede que
 *   multiplos processos ou replicas recuperem o mesmo evento.
 * - Falhas em uma execucao nao interrompem o agendamento (proxima execucao
 *   ocorre normalmente no proximo tick).
 * - Encerramento seguro (SIGTERM/SIGINT): para o timer e aguarda a
 *   execucao em andamento finalizar antes de encerrar.
 * - Logs estruturados JSON com identificador de correlacao (executionId),
 *   sem credenciais, mensagens ou dados pessoais.
 *
 * Desabilitado silenciosamente (sem falhar o servico) quando
 * `DATABASE_URL` nao esta definida.
 */

const DEFAULT_INTERVAL_SECONDS = 300;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 30_000;
const POLL_MS = 100;

let intervalId: ReturnType<typeof setInterval> | null = null;
let isRunning = false;
let started = false;

function parseIntervalSeconds(): number {
  const raw = optionalEnv('WEBHOOK_RECOVERY_INTERVAL_SECONDS');
  const value = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_INTERVAL_SECONDS;
}

function parseShutdownTimeoutMs(): number {
  const raw = optionalEnv('WORKER_SHUTDOWN_TIMEOUT_MS');
  const value = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_SHUTDOWN_TIMEOUT_MS;
}

function isWorkerRequired(): boolean {
  return optionalEnv('WORKER_REQUIRED') === 'true' || optionalEnv('NODE_ENV') === 'production';
}

function log(event: unknown): void {
  console.log(JSON.stringify(event));
}

function categorizeError(error: unknown): string {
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

async function runOnce(executionId: string): Promise<void> {
  if (isRunning) {
    log({
      service: 'whatsapp-recovery-worker',
      stage: 'tick_skipped',
      executionId,
      motivo: 'execucao_em_andamento',
    });
    return;
  }

  isRunning = true;
  const startMs = Date.now();
  let recovered = 0;
  let failed = 0;
  let errors = 0;

  log({
    service: 'whatsapp-recovery-worker',
    stage: 'inicio',
    executionId,
  });

  try {
    const result = await recoverAbandonedWebhookEvents();
    recovered = result.recovered.length;
    failed = result.failed.length;
  } catch (error) {
    errors = 1;
    log({
      service: 'whatsapp-recovery-worker',
      stage: 'erro',
      executionId,
      errorType: categorizeError(error),
    });
  } finally {
    isRunning = false;
    log({
      service: 'whatsapp-recovery-worker',
      stage: 'termino',
      executionId,
      eventos_analisados: recovered + failed,
      recuperados: recovered,
      falhas_permanentes: failed,
      erros: errors,
      duracao_ms: Date.now() - startMs,
    });
  }
}

function tick(): void {
  void runOnce(crypto.randomBytes(8).toString('hex'));
}

function setupShutdownHandlers(): void {
  registerWorkerShutdown('whatsapp-recovery-worker', () => stopWhatsappRecoveryScheduler(parseShutdownTimeoutMs()));
}

/**
 * Inicializa o trabalhador periodico. Idempotente.
 * O primeiro tick ocorre apenas apos o primeiro intervalo, de modo a nao
 * atrasar a disponibilidade do servico.
 *
 * Quando DATABASE_URL não está definida: se o trabalhador for obrigatório
 * (WORKER_REQUIRED=true ou NODE_ENV=production), falha explicitamente
 * (comportamento observável, não é silenciosamente ignorado). Caso contrário,
 * registra desabilitado e não inicia o timer.
 */
export function startWhatsappRecoveryScheduler(): void {
  if (started) return;

  if (!optionalEnv('DATABASE_URL')) {
    if (isWorkerRequired()) {
      throw new Error(
        'DATABASE_URL é obrigatória para o trabalhador de recuperação WhatsApp. Defina-a no ambiente de execução antes de iniciar a aplicação.'
      );
    }
    started = true;
    log({
      service: 'whatsapp-recovery-worker',
      stage: 'desabilitado',
      motivo: 'DATABASE_URL_nao_definida',
    });
    return;
  }

  const intervalMs = parseIntervalSeconds() * 1000;
  intervalId = setInterval(tick, intervalMs);
  started = true;
  setupShutdownHandlers();

  log({
    service: 'whatsapp-recovery-worker',
    stage: 'inicializado',
    intervalo_segundos: parseIntervalSeconds(),
  });
}

/**
 * Para o trabalhador e aguarda a execucao em andamento finalizar.
 * Usado no encerramento seguro do servico (reinicializacao).
 * O timeout é controlado e configurável (WORKER_SHUTDOWN_TIMEOUT_MS,
 * padrão 30000 ms) para não encerrar operações de banco em voo.
 */
export async function stopWhatsappRecoveryScheduler(timeoutMs = parseShutdownTimeoutMs()): Promise<void> {
  if (intervalId !== null) {
    clearInterval(intervalId);
    intervalId = null;
  }

  const deadline = Date.now() + timeoutMs;
  while (isRunning && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }

  started = false;
  unregisterWorkerShutdown('whatsapp-recovery-worker');
}

export function isWhatsappRecoverySchedulerStarted(): boolean {
  return started;
}
