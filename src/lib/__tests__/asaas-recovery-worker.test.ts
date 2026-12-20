import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/asaas-webhook-recovery.ts', () => ({
  recoverAbandonedAsaasEvents: vi.fn(),
}));

import { recoverAbandonedAsaasEvents } from '@/lib/asaas-webhook-recovery';
import {
  startAsaasRecoveryScheduler,
  stopAsaasRecoveryScheduler,
} from '@/lib/workers/asaas-recovery-worker';

const mockRecover = recoverAbandonedAsaasEvents as ReturnType<typeof vi.fn>;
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

function lastLogged(): any {
  const events = loggedEvents();
  return events[events.length - 1];
}

async function flush(): Promise<void> {
  await new Promise<void>((resolve) => queueMicrotask(() => resolve()));
}

function tickOnce(): void {
  vi.advanceTimersByTime(1000);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.restoreAllMocks();
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  mockRecover.mockReset();
  process.env.DATABASE_URL = DATABASE_URL;
  process.env.ASAAS_RECOVERY_INTERVAL_SECONDS = '1';
  delete process.env.WORKER_REQUIRED;
});

afterEach(async () => {
  vi.useRealTimers();
  await stopAsaasRecoveryScheduler().catch(() => {});
  delete process.env.DATABASE_URL;
  delete process.env.ASAAS_RECOVERY_INTERVAL_SECONDS;
  delete process.env.WORKER_REQUIRED;
});

describe('asaas-recovery-worker', () => {
  it('executa periodicamente conforme o intervalo configurado por variável de ambiente', async () => {
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    startAsaasRecoveryScheduler();

    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(1);

    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(2);

    const terms = loggedEvents().filter((e) => e.stage === 'termino');
    expect(terms.length).toBe(2);
    terms.forEach((t) => {
      expect(t.executionId).toBeDefined();
      expect(t.erros).toBe(0);
      expect(typeof t.duracao_ms).toBe('number');
    });
  });

  it('não recupera nada quando não há eventos pendentes', async () => {
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    startAsaasRecoveryScheduler();
    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(1);

    const term = lastLogged();
    expect(term.stage).toBe('termino');
    expect(term.recuperados).toBe(0);
    expect(term.falhas_permanentes).toBe(0);
  });

  it('registra falhas permanentes quando o mecanismo as devolve', async () => {
    mockRecover.mockResolvedValue({
      recovered: [],
      failed: [{ id: 'evt-1', event_id: 'event-1', processing_attempt: 6 }],
    });

    startAsaasRecoveryScheduler();
    tickOnce();
    await flush();

    const term = lastLogged();
    expect(term.falhas_permanentes).toBe(1);
    expect(term.recuperados).toBe(0);
  });

  it('não inicia sobreposição quando uma execução já está em andamento (mutex)', async () => {
    let resolveFirst: () => void;
    const first = new Promise<void>((resolve) => {
      resolveFirst = resolve;
    });
    mockRecover.mockImplementation(() => first);

    startAsaasRecoveryScheduler();
    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(1);

    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(1);

    const skipped = loggedEvents().filter((e) => e.stage === 'tick_skipped');
    expect(skipped.length).toBe(1);
    expect(skipped[0].motivo).toBe('execucao_em_andamento');

    resolveFirst!();
    await first;
  });

  it('não interrompe o agendamento após falha de conexão com banco', async () => {
    mockRecover.mockRejectedValueOnce(new Error('connect ECONNREFUSED localhost:5432'));
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    startAsaasRecoveryScheduler();
    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(1);

    const errorLog = loggedEvents().find((e) => e.stage === 'erro');
    expect(errorLog).toBeDefined();
    expect(errorLog.errorType).toBe('external_unavailable');

    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(2);
  });

  it('permite reinicialização: stop seguido de novo start', async () => {
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    startAsaasRecoveryScheduler();
    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(1);

    await stopAsaasRecoveryScheduler();
    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(1);

    startAsaasRecoveryScheduler();
    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(2);
  });

  it('não dispara execuções quando DATABASE_URL não está definida', async () => {
    delete process.env.DATABASE_URL;
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    startAsaasRecoveryScheduler();
    vi.advanceTimersByTime(600_000);
    await flush();
    expect(mockRecover).not.toHaveBeenCalled();
    expect(loggedEvents().some((e) => e.stage === 'desabilitado')).toBe(true);
  });

  it('falha explicitamente quando DATABASE_URL ausente e WORKER_REQUIRED (produção)', async () => {
    delete process.env.DATABASE_URL;
    process.env.WORKER_REQUIRED = 'true';
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    expect(() => startAsaasRecoveryScheduler()).toThrow(/DATABASE_URL é obrigatória/);
    expect(mockRecover).not.toHaveBeenCalled();
  });

  it('logs não contêm credenciais nem dados pessoais', async () => {
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    startAsaasRecoveryScheduler();
    tickOnce();
    await flush();

    const all = JSON.stringify(loggedEvents());
    expect(all).not.toContain('DATABASE_URL');
    expect(all).not.toContain('ASAAS_RECOVERY_INTERVAL_SECONDS');
    expect(all).not.toContain('senha');
    expect(all).not.toContain('secret');
    expect(all).not.toContain('token');
    expect(loggedEvents().some((e) => e.executionId && e.stage === 'inicio')).toBe(true);
    expect(loggedEvents().some((e) => e.executionId && e.stage === 'termino')).toBe(true);
  });
});
