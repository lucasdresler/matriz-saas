import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/db.ts', () => ({
  query: vi.fn(),
}));

import { query } from '@/lib/db';
import {
  insertOutboxEntries,
  claimPendingOutboxRows,
  markOutboxDone,
  markOutboxFailure,
} from '@/lib/asaas-outbox';

const mockQuery = query as ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
});

describe('asaas-outbox — insertOutboxEntries', () => {
  it('insere cada entrada com status pending e idempotency_key', async () => {
    const client = { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 1 }) };
    const entries = [
      {
        asaas_event_id: 'evt-1',
        effect_type: 'whatsapp_notification',
        idempotency_key: 'asaas:outbox:evt-1:whatsapp:confirmado',
        payload: { stage: 'confirmado' },
      },
    ];
    await insertOutboxEntries(client, entries);
    expect(client.query).toHaveBeenCalledTimes(1);
    const [sql, params] = client.query.mock.calls[0];
    expect(String(sql)).toContain("VALUES ($1, $2, $3, $4, 'pending')");
    expect(String(sql)).toContain('ON CONFLICT (idempotency_key) DO NOTHING');
    expect(params[0]).toBe('evt-1');
    expect(params[1]).toBe('whatsapp_notification');
    expect(params[2]).toBe('asaas:outbox:evt-1:whatsapp:confirmado');
  });

  it('ON CONFLICT idempotency_key evita duplicidade (mesma chave chamada duas vezes)', async () => {
    const client = { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 1 }) };
    const entries = [
      {
        asaas_event_id: 'evt-1',
        effect_type: 'whatsapp_notification',
        idempotency_key: 'asaas:outbox:evt-1:whatsapp:confirmado',
        payload: { stage: 'confirmado' },
      },
    ];
    await insertOutboxEntries(client, entries);
    await insertOutboxEntries(client, entries);
    expect(client.query).toHaveBeenCalledTimes(2);
  });
});

describe('asaas-outbox — claimPendingOutboxRows', () => {
  it('reivindica linhas pendentes com FOR UPDATE SKIP LOCKED', async () => {
    mockQuery.mockResolvedValue({
      rows: [{ id: 'o-1', asaas_event_id: 'evt-1', effect_type: 'whatsapp_notification', idempotency_key: 'k', payload: {}, status: 'processing', attempts: 1, max_attempts: 5 }],
      rowCount: 1,
    });

    const rows = await claimPendingOutboxRows(5);

    expect(rows.length).toBe(1);
    expect(rows[0].status).toBe('processing');
    expect(rows[0].attempts).toBe(1);
    const recoverySql = String(mockQuery.mock.calls[0][0]);
    expect(recoverySql).toContain("status = 'processing'");
    expect(recoverySql).toContain("INTERVAL '30 minutes'");
    expect(recoverySql).toContain("THEN 'failed' ELSE 'pending'");
    const sql = String(mockQuery.mock.calls[1][0]);
    expect(sql).toContain('FOR UPDATE SKIP LOCKED');
    expect(sql).toContain("status = 'pending'");
    expect(sql).toContain('ORDER BY created_at ASC');
  });

  it('recupera claims abandonados e encerra os que já consumiram max_attempts', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 2 });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    await claimPendingOutboxRows(5);
    const [sql] = mockQuery.mock.calls[0];
    expect(String(sql)).toContain("CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'pending' END");
    expect(String(sql)).toContain("last_error = 'worker_interrupted'");
    expect(String(sql)).toContain("INTERVAL '30 minutes'");
  });

  it('respeita o limite de lote com CTE MATERIALIZED para evitar Nested Loop Semi Join', async () => {
    mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
    await claimPendingOutboxRows(10);
    const [sql, params] = mockQuery.mock.calls[1];
    expect(String(sql)).toContain('AS MATERIALIZED');
    expect(String(sql)).not.toContain('WHERE id IN');
    expect(params[0]).toBe(10);
  });
});

describe('asaas-outbox — markOutboxDone', () => {
  it('marca a linha como done apenas se estiver processing', async () => {
    mockQuery.mockResolvedValue({ rows: [], rowCount: 1 });
    await markOutboxDone('o-1');
    const [sql] = mockQuery.mock.calls[0];
    expect(String(sql)).toContain("status = 'done'");
    expect(String(sql)).toContain("AND status = 'processing'");
  });
});

describe('asaas-outbox — markOutboxFailure', () => {
  it('marca como retry quando attempts ainda abaixo de max_attempts', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ attempts: 2, max_attempts: 5 }], rowCount: 1 }) // select
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // update pending
    const outcome = await markOutboxFailure('o-1', new Error('timeout externa'), 5);
    expect(outcome).toBe('retry');
    const sqls = mockQuery.mock.calls.map((c) => String(c[0]));
    expect(sqls.some((s) => s.includes("status = 'pending'"))).toBe(true);
    expect(sqls.some((s) => s.includes("status = 'failed'"))).toBe(false);
  });

  it('não consome tentativas enquanto faltam variáveis da integração AllLogic Partners', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });
    const outcome = await markOutboxFailure(
      'o-affiliate',
      new Error('Variável de ambiente obrigatória não definida: ALLLOGIC_PARTNERS_WEBHOOK_SECRET'),
      5,
    );
    expect(outcome).toBe('retry');
    const [sql, params] = mockQuery.mock.calls[0];
    expect(String(sql)).toContain("status = 'pending'");
    expect(String(sql)).toContain('attempts = GREATEST(attempts - 1, 0)');
    expect(params).toEqual(['o-affiliate']);
  });

  it('marca como falha permanente quando attempts excede max_attempts', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ attempts: 5, max_attempts: 5 }], rowCount: 1 }) // select
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // update failed
    const outcome = await markOutboxFailure('o-1', new Error('falha do provedor externo'), 5);
    expect(outcome).toBe('permanent');
    const sqls = mockQuery.mock.calls.map((c) => String(c[0]));
    expect(sqls.some((s) => s.includes("status = 'failed'"))).toBe(true);
    // last_error armazena apenas categoria generica
    const params = mockQuery.mock.calls[1][1];
    expect(params[0]).toBe('external');
  });
});
