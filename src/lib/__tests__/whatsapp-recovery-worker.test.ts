import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/whatsapp-webhook-recovery.ts', () => ({
  recoverAbandonedWebhookEvents: vi.fn(),
}));

import { recoverAbandonedWebhookEvents } from '@/lib/whatsapp-webhook-recovery';
import {
  startWhatsappRecoveryScheduler,
  stopWhatsappRecoveryScheduler,
} from '@/lib/workers/whatsapp-recovery-worker';

const DEFAULT_INTERVAL_MS = 300 * 1000;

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
  process.env.WEBHOOK_RECOVERY_INTERVAL_SECONDS = '1';
});

afterEach(async () => {
  vi.useRealTimers();
  await stopWhatsappRecoveryScheduler();
});

describe('whatsapp-recovery-worker', () => {
  it('executa periodicamente conforme o intervalo configurado por variavel de ambiente', async () => {
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    startWhatsappRecoveryScheduler();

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
      expect(t.eventos_analisados).toBe(0);
      expect(t.recuperados).toBe(0);
      expect(t.falhas_permanentes).toBe(0);
      expect(t.erros).toBe(0);
      expect(typeof t.duracao_ms).toBe('number');
    });
  });

  it('nao recupera nada quando nao ha eventos pendentes', async () => {
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    startWhatsappRecoveryScheduler();
    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(1);

    const term = lastLogged();
    expect(term.stage).toBe('termino');
    expect(term.recuperados).toBe(0);
    expect(term.falhas_permanentes).toBe(0);
    expect(term.erros).toBe(0);
    expect(term.eventos_analisados).toBe(0);
  });

  it('registra eventos recuperados quando o mecanismo os devolve', async () => {
    mockRecover.mockResolvedValue({
      recovered: [{ id: 'evt-1', event_id: 'event-1', instance_name: 'inst-a' }],
      failed: [],
    });

    startWhatsappRecoveryScheduler();
    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(1);

    const term = lastLogged();
    expect(term.recuperados).toBe(1);
    expect(term.eventos_analisados).toBe(1);
  });

  it('registra falhas permanentes quando o mecanismo as devolve', async () => {
    mockRecover.mockResolvedValue({
      recovered: [],
      failed: [
        { id: 'evt-1', event_id: 'event-1', instance_name: 'inst-a', processing_attempt: 6 },
      ],
    });

    startWhatsappRecoveryScheduler();
    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(1);

    const term = lastLogged();
    expect(term.falhas_permanentes).toBe(1);
    expect(term.recuperados).toBe(0);
    expect(term.eventos_analisados).toBe(1);
  });

  it('usa o intervalo default quando a variavel de ambiente esta ausente', async () => {
    delete process.env.WEBHOOK_RECOVERY_INTERVAL_SECONDS;
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    startWhatsappRecoveryScheduler();
    tickOnce();
    await flush();
    expect(mockRecover).not.toHaveBeenCalled();

    vi.advanceTimersByTime(DEFAULT_INTERVAL_MS - 2000);
    await flush();
    expect(mockRecover).not.toHaveBeenCalled();

    vi.advanceTimersByTime(2000);
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(1);
  });

  it('nao inicia sobreposicao quando uma execucao ja esta em andamento (mutex)', async () => {
    let resolveFirst: () => void;
    const first = new Promise<void>((resolve) => {
      resolveFirst = resolve;
    });
    mockRecover.mockImplementation(() => first);

    startWhatsappRecoveryScheduler();
    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(1);

    // Segundo disparo do timer enquanto a primeira execucao ainda esta voando.
    tickOnce();
    await flush();

    expect(mockRecover).toHaveBeenCalledTimes(1);

    const skipped = loggedEvents().filter((e) => e.stage === 'tick_skipped');
    expect(skipped.length).toBe(1);
    expect(skipped[0].motivo).toBe('execucao_em_andamento');

    resolveFirst!();
    await first;
  });

  it('nao interrompe o agendamento apos falha de conexao com banco', async () => {
    mockRecover.mockRejectedValueOnce(new Error('connect ECONNREFUSED localhost:5432'));
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    startWhatsappRecoveryScheduler();
    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(1);

    const errorLog = loggedEvents().find((e) => e.stage === 'erro');
    expect(errorLog).toBeDefined();
    expect(errorLog.errorType).toBe('external_unavailable');

    expect(
      loggedEvents().some((e) => e.stage === 'termino' && e.erros === 1)
    ).toBe(true);

    // Proximo tick continua acontecendo normalmente.
    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(2);

    expect(
      loggedEvents().some((e) => e.stage === 'termino' && e.erros === 0)
    ).toBe(true);
  });

  it('permite reinicializacao: stop seguido de novo start', async () => {
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    startWhatsappRecoveryScheduler();
    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(1);

    await stopWhatsappRecoveryScheduler();
    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(1);

    startWhatsappRecoveryScheduler();
    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(2);
  });

  it('falha de uma execucao nao impede a execucao seguinte', async () => {
    mockRecover.mockRejectedValueOnce(new Error('falha transitória'));
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    startWhatsappRecoveryScheduler();
    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(1);

    expect(loggedEvents().some((e) => e.stage === 'erro')).toBe(true);

    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(2);

    const terms = loggedEvents().filter((e) => e.stage === 'termino');
    expect(terms.some((t) => t.erros === 1)).toBe(true);
    expect(terms.some((t) => t.erros === 0)).toBe(true);
  });

  it('nao dispara execucoes quando DATABASE_URL nao esta definida', async () => {
    delete process.env.DATABASE_URL;
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    startWhatsappRecoveryScheduler();
    vi.advanceTimersByTime(600_000);
    await flush();
    expect(mockRecover).not.toHaveBeenCalled();
    expect(loggedEvents().some((e) => e.stage === 'desabilitado')).toBe(true);
  });

  it('logs nao contem credenciais nem variaveis de ambiente', async () => {
    mockRecover.mockResolvedValue({ recovered: [], failed: [] });

    startWhatsappRecoveryScheduler();
    tickOnce();
    await flush();
    expect(mockRecover).toHaveBeenCalledTimes(1);

    const all = JSON.stringify(loggedEvents());
    expect(all).not.toContain('DATABASE_URL');
    expect(all).not.toContain('WEBHOOK_RECOVERY_INTERVAL_SECONDS');
    expect(all).not.toContain('senha');
    expect(all).not.toContain('secret');
    expect(all).not.toContain('token');
    expect(all).not.toContain('event-');
    expect(loggedEvents().some((e) => e.executionId && e.stage === 'inicio')).toBe(
      true
    );
    expect(loggedEvents().some((e) => e.executionId && e.stage === 'termino')).toBe(
      true
    );
  });
});
