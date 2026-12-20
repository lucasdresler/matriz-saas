import crypto from 'crypto';

import { recoverAbandonedAsaasEvents } from '@/lib/asaas-webhook-recovery';
import { optionalEnv } from '@/lib/env';
import {
  registerWorkerShutdown,
  unregisterWorkerShutdown,
} from '@/lib/workers/shutdown-coordinator';

/**
 * Trabalhador de recuperação periódica de eventos Asaas abandonados em
 * 'processing'.
 *
 * Não depende da chegada de novos webhooks: o timer dispara independentemente,
 * garantindo que eventos presos sejam reapontados para reprocessamento ou
 * marcados como falha permanente.
 *
 * Reutiliza o padrão do worker WhatsApp (mutex em memória, FOR UPDATE SKIP
 * LOCKED, TTL configurável, limite de tentativas, encerramento seguro) sem
 * acoplar regras financeiras do Asaas ao worker do WhatsApp.
 *
 * Desabilitado (com log explícito) quando DATABASE_URL não está definida. Em
 * produção (NODE_ENV=production) ou quando WORKER_REQUIRED=true, a ausência de
 * DATABASE_URL é tratada como falha de configuração explícita e observável
 * (não é silenciosamente ignorada).
 */

const DEFAULT_INTERVAL_SECONDS = 300;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 30_000;
const POLL_MS = 100;

let intervalId: ReturnType<typeof setInterval> | null = null;
let isRunning = false;
let started = false;

function parseIntervalSeconds(): number {
  const raw = optionalEnv('ASAAS_RECOVERY_INTERVAL_SECONDS');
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
      service: 'asaas-recovery-worker',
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
    service: 'asaas-recovery-worker',
    stage: 'inicio',
    executionId,
  });

  try {
    const result = await recoverAbandonedAsaasEvents();
    recovered = result.recovered.length;
    failed = result.failed.length;
  } catch (error) {
    errors = 1;
    log({
      service: 'asaas-recovery-worker',
      stage: 'erro',
      executionId,
      errorType: categorizeError(error),
    });
  } finally {
    isRunning = false;
    log({
      service: 'asaas-recovery-worker',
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
  registerWorkerShutdown('asaas-recovery-worker', () => stopAsaasRecoveryScheduler(parseShutdownTimeoutMs()));
}

export function startAsaasRecoveryScheduler(): void {
  if (started) return;

  if (!optionalEnv('DATABASE_URL')) {
    started = true;
    if (isWorkerRequired()) {
      throw new Error(
        'DATABASE_URL é obrigatória para o trabalhador de recuperação Asaas. Defina-a no ambiente de execução antes de iniciar a aplicação.'
      );
    }
    log({
      service: 'asaas-recovery-worker',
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
    service: 'asaas-recovery-worker',
    stage: 'inicializado',
    intervalo_segundos: parseIntervalSeconds(),
  });
}

export async function stopAsaasRecoveryScheduler(timeoutMs = parseShutdownTimeoutMs()): Promise<void> {
  if (intervalId !== null) {
    clearInterval(intervalId);
    intervalId = null;
  }

  const deadline = Date.now() + timeoutMs;
  while (isRunning && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }

  started = false;
  unregisterWorkerShutdown('asaas-recovery-worker');
}

export function isAsaasRecoverySchedulerStarted(): boolean {
  return started;
}
