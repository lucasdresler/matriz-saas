import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/db.ts', () => ({
  query: vi.fn(),
}));

import { query } from '@/lib/db';
import { recoverAbandonedWebhookEvents } from '@/lib/whatsapp-webhook-recovery';

const mockQuery = query as ReturnType<typeof vi.fn>;

const nowMs = () => Date.now();

const processingOld = {
  id: 'evt-old',
  event_id: 'event-old',
  instance_name: 'instancia-org-a',
  status: 'processing',
  claimed_at: new Date(nowMs() - 600_000).toISOString(), // 10 min atras
  processing_attempt: 1,
};

const processingRecent = {
  id: 'evt-recent',
  event_id: 'event-recent',
  instance_name: 'instancia-org-a',
  status: 'processing',
  claimed_at: new Date(nowMs() - 60_000).toISOString(), // 1 min atras
  processing_attempt: 1,
};

const processingMaxAttempts = {
  id: 'evt-max',
  event_id: 'event-max',
  instance_name: 'instancia-org-a',
  status: 'processing',
  claimed_at: new Date(nowMs() - 600_000).toISOString(),
  processing_attempt: 5, // igual ao limite padrao (5)
};

const receivedEvent = {
  id: 'evt-received',
  event_id: 'event-received',
  instance_name: 'instancia-org-a',
  status: 'received',
};

const processedEvent = {
  id: 'evt-processed',
  event_id: 'event-processed',
  instance_name: 'instancia-org-a',
  status: 'processed',
};

function scenarioRows(rows: any[]) {
  mockQuery.mockImplementation((sql: string, params: any[] = []) => {
    const isUpdate = String(sql).includes('UPDATE public.whatsapp_webhook_events');
    const isProcessing = String(sql).includes("status = 'processing'");
    const hasSkipLocked = String(sql).includes('SKIP LOCKED');
    const hasReturning = String(sql).includes('RETURNING');

    if (!isUpdate || !isProcessing || !hasReturning || !hasSkipLocked) {
      return Promise.resolve({ rows: [], rowCount: 0 });
    }

    const ttlSeconds = Number(params[0]) || 300;
    const maxAttempts = Number(params[1]) || 5;
    const ttlMs = ttlSeconds * 1000;
    const current = nowMs();

    const isAbandoned = (r: any) =>
      r.status === 'processing' &&
      !!r.claimed_at &&
      current - new Date(r.claimed_at).getTime() >= ttlMs;

    const eligible = rows.filter(
      (r) => isAbandoned(r) && r.processing_attempt < maxAttempts
    );
    const failed = rows.filter(
      (r) => isAbandoned(r) && r.processing_attempt >= maxAttempts
    );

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
  delete process.env.WEBHOOK_EVENT_CLAIM_TTL_SECONDS;
  delete process.env.WEBHOOK_EVENT_MAX_ATTEMPTS;
});

describe('whatsapp-webhook-recovery (ETAPA 10 - V-1)', () => {
  it('redefine eventos abandonados (processing mais antigo que o TTL) para received', async () => {
    scenarioRows([processingOld, processingRecent, receivedEvent, processedEvent]);

    const result = await recoverAbandonedWebhookEvents();

    expect(result.recovered.map((r) => r.event_id)).toEqual(['event-old']);
    expect(result.recovered.map((r) => r.instance_name)).toEqual(['instancia-org-a']);
    expect(result.failed).toEqual([]);
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it('nao redefine eventos processing recentes (dentro do TTL)', async () => {
    scenarioRows([processingRecent, processingOld]);

    const result = await recoverAbandonedWebhookEvents();

    expect(result.recovered.map((r) => r.event_id)).toEqual(['event-old']);
    expect(result.recovered.map((r) => r.event_id)).not.toContain('event-recent');
  });

  it('marca como failed eventos abandonados que excederam o limite de tentativas (falha permanente)', async () => {
    scenarioRows([processingMaxAttempts, processingOld]);

    const result = await recoverAbandonedWebhookEvents();

    expect(result.failed.map((f) => f.event_id)).toEqual(['event-max']);
    expect(result.failed[0].processing_attempt).toBe(6);
    expect(result.recovered.map((r) => r.event_id)).not.toContain('event-max');
  });

  it('usa SKIP LOCKED para evitar dupla recuperacao por workers concorrentes', async () => {
    scenarioRows([processingOld, processingRecent]);

    await recoverAbandonedWebhookEvents();

    const sqls = mockQuery.mock.calls.map((c) => String(c[0]));
    expect(sqls.some((s) => s.includes('SKIP LOCKED'))).toBe(true);
    expect(sqls.some((s) => s.includes('claimed_at <'))).toBe(true);
    expect(sqls.some((s) => s.includes('processing_attempt <'))).toBe(true);
    expect(sqls.some((s) => s.includes('processing_attempt >='))).toBe(true);
  });

  it('respeita TTL configurado por variavel de ambiente', async () => {
    process.env.WEBHOOK_EVENT_CLAIM_TTL_SECONDS = '60'; // 1 min
    const older = {
      ...processingRecent,
      claimed_at: new Date(nowMs() - 120_000).toISOString(),
    }; // 2 min atras -> excede TTL de 60s
    scenarioRows([older]);

    const result = await recoverAbandonedWebhookEvents();
    expect(result.recovered.map((r) => r.event_id)).toEqual(['event-recent']);
  });

  it('respeita limite de tentativas configurado por variavel de ambiente', async () => {
    process.env.WEBHOOK_EVENT_MAX_ATTEMPTS = '2';
    const attempts2 = { ...processingOld, processing_attempt: 2 };
    scenarioRows([attempts2]);

    const result = await recoverAbandonedWebhookEvents();
    // attempt 2 >= max 2 -> falha permanente, nao redefine para received
    expect(result.recovered).toEqual([]);
    expect(result.failed.map((f) => f.event_id)).toEqual(['event-old']);
  });

  it('propaga erro de consulta ao banco', async () => {
    mockQuery.mockRejectedValue(new Error('falha de banco'));
    await expect(recoverAbandonedWebhookEvents()).rejects.toThrow('falha de banco');
  });

  it('nao recupera eventos em received, processed ou failed', async () => {
    scenarioRows([receivedEvent, processedEvent]);

    const result = await recoverAbandonedWebhookEvents();
    expect(result.recovered).toEqual([]);
    expect(result.failed).toEqual([]);
  });
});
