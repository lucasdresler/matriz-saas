import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/db.ts', () => ({
  query: vi.fn(),
}));

import { query } from '@/lib/db';
import { recoverAbandonedAsaasEvents, recordAsaasProcessingError } from '@/lib/asaas-webhook-recovery';

const mockQuery = query as ReturnType<typeof vi.fn>;

const processingOld = {
  id: 'evt-old',
  event_id: 'event-old',
  status: 'processing',
  claimed_at: new Date(Date.now() - 600_000).toISOString(),
  processing_attempt: 1,
};

const processingRecent = {
  id: 'evt-recent',
  event_id: 'event-recent',
  status: 'processing',
  claimed_at: new Date(Date.now() - 60_000).toISOString(),
  processing_attempt: 1,
};

const processingMaxAttempts = {
  id: 'evt-max',
  event_id: 'event-max',
  status: 'processing',
  claimed_at: new Date(Date.now() - 600_000).toISOString(),
  processing_attempt: 5,
};

const receivedEvent = { id: 'evt-received', event_id: 'event-received', status: 'received' };
const processedEvent = { id: 'evt-processed', event_id: 'event-processed', status: 'processed' };

function scenarioRows(rows: any[]) {
  mockQuery.mockImplementation((sql: string, params: any[] = []) => {
    const isUpdate = String(sql).includes('UPDATE public.asaas_webhook_events');
    const isProcessing = String(sql).includes("status = 'processing'");
    const hasSkipLocked = String(sql).includes('SKIP LOCKED');
    const hasReturning = String(sql).includes('RETURNING');

    if (!isUpdate || !isProcessing || !hasReturning || !hasSkipLocked) {
      return Promise.resolve({ rows: [], rowCount: 0 });
    }

    const ttlSeconds = Number(params[0]) || 300;
    const maxAttempts = Number(params[1]) || 5;
    const ttlMs = ttlSeconds * 1000;
    const current = Date.now();

    const isAbandoned = (r: any) =>
      r.status === 'processing' &&
      !!r.claimed_at &&
      current - new Date(r.claimed_at).getTime() >= ttlMs;

    const eligible = rows.filter((r) => isAbandoned(r) && r.processing_attempt < maxAttempts);
    const failed = rows.filter((r) => isAbandoned(r) && r.processing_attempt >= maxAttempts);

    const targetMax = String(sql).includes('processing_attempt >= $2');
    const targetRows = targetMax ? failed : eligible;

    return Promise.resolve({
      rows: targetRows.map((r) => ({ ...r, processing_attempt: r.processing_attempt + 1 })),
      rowCount: targetRows.length,
    });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.ASAAS_EVENT_CLAIM_TTL_SECONDS;
  delete process.env.ASAAS_EVENT_MAX_ATTEMPTS;
});

describe('asaas-webhook-recovery (ETAPA 14 - A-2)', () => {
  it('redefine eventos abandonados (processing mais antigo que o TTL) para received', async () => {
    scenarioRows([processingOld, processingRecent, receivedEvent, processedEvent]);

    const result = await recoverAbandonedAsaasEvents();

    expect(result.recovered.map((r) => r.event_id)).toEqual(['event-old']);
    expect(result.failed).toEqual([]);
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it('não redefine eventos processing recentes (dentro do TTL)', async () => {
    scenarioRows([processingRecent, processingOld]);

    const result = await recoverAbandonedAsaasEvents();

    expect(result.recovered.map((r) => r.event_id)).toEqual(['event-old']);
    expect(result.recovered.map((r) => r.event_id)).not.toContain('event-recent');
  });

  it('marca como failed eventos abandonados que excederam o limite de tentativas (falha permanente)', async () => {
    scenarioRows([processingMaxAttempts, processingOld]);

    const result = await recoverAbandonedAsaasEvents();

    expect(result.failed.map((f) => f.event_id)).toEqual(['event-max']);
    expect(result.failed[0].processing_attempt).toBe(6);
    expect(result.recovered.map((r) => r.event_id)).not.toContain('event-max');
  });

  it('usa FOR UPDATE SKIP LOCKED para evitar dupla recuperação por workers concorrentes', async () => {
    scenarioRows([processingOld, processingRecent]);

    await recoverAbandonedAsaasEvents();

    const sqls = mockQuery.mock.calls.map((c) => String(c[0]));
    expect(sqls.some((s) => s.includes('SKIP LOCKED'))).toBe(true);
    expect(sqls.some((s) => s.includes('claimed_at <'))).toBe(true);
    expect(sqls.some((s) => s.includes('processing_attempt <'))).toBe(true);
    expect(sqls.some((s) => s.includes('processing_attempt >='))).toBe(true);
  });

  it('respeita TTL configurado por variável de ambiente', async () => {
    process.env.ASAAS_EVENT_CLAIM_TTL_SECONDS = '60';
    const older = { ...processingRecent, claimed_at: new Date(Date.now() - 120_000).toISOString() };
    scenarioRows([older]);

    const result = await recoverAbandonedAsaasEvents();
    expect(result.recovered.map((r) => r.event_id)).toEqual(['event-recent']);
  });

  it('respeita limite de tentativas configurado por variável de ambiente', async () => {
    process.env.ASAAS_EVENT_MAX_ATTEMPTS = '2';
    const attempts2 = { ...processingOld, processing_attempt: 2 };
    scenarioRows([attempts2]);

    const result = await recoverAbandonedAsaasEvents();
    expect(result.recovered).toEqual([]);
    expect(result.failed.map((f) => f.event_id)).toEqual(['event-old']);
  });

  it('propaga erro de consulta ao banco', async () => {
    mockQuery.mockRejectedValue(new Error('falha de banco'));
    await expect(recoverAbandonedAsaasEvents()).rejects.toThrow('falha de banco');
  });

  it('não recupera eventos em received, processed ou failed', async () => {
    scenarioRows([receivedEvent, processedEvent]);

    const result = await recoverAbandonedAsaasEvents();
    expect(result.recovered).toEqual([]);
    expect(result.failed).toEqual([]);
  });

  it('recordAsaasProcessingError registra categoria genérica sem credenciais', async () => {
    mockQuery.mockResolvedValue({ rows: [], rowCount: 1 });
    await recordAsaasProcessingError('evt-1', new Error('connect ECONNREFUSED'));
    const [sql, params] = mockQuery.mock.calls[0];
    expect(String(sql)).toContain('last_error');
    expect(String(sql)).not.toContain('ECONNREFUSED');
    expect(params[0]).toBe('external_unavailable');
    expect(params[1]).toBe('evt-1');
  });
});
