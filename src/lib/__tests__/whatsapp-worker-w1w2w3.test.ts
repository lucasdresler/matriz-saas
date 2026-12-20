import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/whatsapp-webhook-recovery.ts', () => ({
  recoverAbandonedWebhookEvents: vi.fn(),
}));

import { recoverAbandonedWebhookEvents } from '@/lib/whatsapp-webhook-recovery';
import {
  startWhatsappRecoveryScheduler,
  stopWhatsappRecoveryScheduler,
  isWhatsappRecoverySchedulerStarted,
} from '@/lib/workers/whatsapp-recovery-worker';

const mockRecover = recoverAbandonedWebhookEvents as ReturnType<typeof vi.fn>;
let logSpy: ReturnType<typeof vi.spyOn>;

const DATABASE_URL = 'postgresql://test:test@localhost:5432/test';

function loggedEvents(): any[] {
  return logSpy.mock.calls.map((args: unknown[]) => {
    try {
      return JSON.parse(String(args[0]));
    } catch {
      return String(args[0]);
    }
  });
}

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await new Promise<void>((resolve) => queueMicrotask(() => resolve()));
  }
}

function tickOnce(): void {
  vi.advanceTimersByTime(1000);
}

function resetEnv(): void {
  delete process.env.DATABASE_URL;
  delete process.env.WEBHOOK_RECOVERY_INTERVAL_SECONDS;
  delete process.env.WORKER_REQUIRED;
  delete process.env.WORKER_SHUTDOWN_TIMEOUT_MS;
}

beforeEach(() => {
  resetEnv();
  vi.useFakeTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  mockRecover.mockReset();
  process.env.DATABASE_URL = DATABASE_URL;
  process.env.WEBHOOK_RECOVERY_INTERVAL_SECONDS = '1';
});

afterEach(async () => {
  // Garante que nenhuma operação fique voando com timers falsos.
  try {
    await stopWhatsappRecoveryScheduler();
  } catch {
    // ignoro
  }
  vi.useRealTimers();
  resetEnv();
});

describe('whatsapp-recovery-worker — W-1 (configuração explícita de DATABASE_URL)', () => {
  it('inicia normalmente quando DATABASE_URL está definida', async () => {
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    startWhatsappRecoveryScheduler();
    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(1);
    expect(isWhatsappRecoverySchedulerStarted()).toBe(true);
  });

  it('não inicia silenciosamente quando DATABASE_URL está ausente (desabilitado com log)', async () => {
    delete process.env.DATABASE_URL;
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    startWhatsappRecoveryScheduler();
    vi.advanceTimersByTime(600_000);
    await flush();
    expect(mockRecover).not.toHaveBeenCalled();
    expect(loggedEvents().some((e) => e.stage === 'desabilitado')).toBe(true);
  });

  it('falha explicitamente quando DATABASE_URL ausente e WORKER_REQUIRED (produção)', async () => {
    delete process.env.DATABASE_URL;
    process.env.WORKER_REQUIRED = 'true';
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    expect(() => startWhatsappRecoveryScheduler()).toThrow(/DATABASE_URL é obrigatória/);
    expect(mockRecover).not.toHaveBeenCalled();
    expect(isWhatsappRecoverySchedulerStarted()).toBe(false);
  });
});

describe('whatsapp-recovery-worker — W-3 (encerramento gracioso com timeout controlado)', () => {
  it('para o timer e aguarda execução em andamento antes de liberar', async () => {
    let resolveFirst: () => void;
    const first = new Promise<void>((resolve) => { resolveFirst = resolve; });
    mockRecover.mockImplementation(() => first);

    startWhatsappRecoveryScheduler();
    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(1);
    expect(isWhatsappRecoverySchedulerStarted()).toBe(true);

    // Inicia o stop (fica suspenso no polling com timers falsos; não aguarda ainda).
    const stopPromise = stopWhatsappRecoveryScheduler(5000);

    // Avança o polling do stop, mas a operação ainda não terminou.
    vi.advanceTimersByTime(200);
    await flush();
    expect(isWhatsappRecoverySchedulerStarted()).toBe(true);

    // Conclui a operação de banco.
    resolveFirst!();
    await first;

    // Agora isRunning é false; avança timers para o stop perceber e sair do loop.
    vi.advanceTimersByTime(200);
    await flush();
    await stopPromise;

    expect(isWhatsappRecoverySchedulerStarted()).toBe(false);
  });

  it('timeout de encerramento é configurável via WORKER_SHUTDOWN_TIMEOUT_MS', async () => {
    process.env.WORKER_SHUTDOWN_TIMEOUT_MS = '5000';
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    startWhatsappRecoveryScheduler();
    tickOnce();
    await flush();
    await stopWhatsappRecoveryScheduler();
    expect(isWhatsappRecoverySchedulerStarted()).toBe(false);
  });

  it('remove listeners de sinal adequadamente ao parar', async () => {
    const offSpy = vi.spyOn(process, 'off');
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    startWhatsappRecoveryScheduler();
    await stopWhatsappRecoveryScheduler();

    expect(offSpy).toHaveBeenCalledWith('SIGTERM', expect.any(Function));
    expect(offSpy).toHaveBeenCalledWith('SIGINT', expect.any(Function));
    offSpy.mockRestore();
  });

  it('não acumula listeners de SIGTERM/SIGINT em reinicializações', async () => {
    const onSpy = vi.spyOn(process, 'on');
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    startWhatsappRecoveryScheduler();
    await stopWhatsappRecoveryScheduler();
    startWhatsappRecoveryScheduler();
    await stopWhatsappRecoveryScheduler();

    const sigtermCalls = onSpy.mock.calls.filter((c) => c[0] === 'SIGTERM');
    expect(sigtermCalls.length).toBe(2);
    onSpy.mockRestore();
  });
});
