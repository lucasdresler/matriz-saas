import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock do pg.Pool para capturar chamadas de set_config por client/transacao.
const setConfigCalls: Array<{ clientId: string; sql: string; params: unknown[] }> = [];

let clientCounter = 0;
function makeClient() {
  const id = `client-${++clientCounter}`;
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (String(sql).includes("set_config('app.current_user_email'")) {
      setConfigCalls.push({ clientId: id, sql: String(sql), params: [...params] });
    }
    return { rows: [], rowCount: 0 };
  });
  const client = {
    id,
    query,
    release: vi.fn(),
  } as any;
  return client;
}

const mockConnect = vi.fn(async () => makeClient());
const mockPoolQuery = vi.fn(async () => ({
  rows: [],
  rowCount: 0,
}));
const mockEnd = vi.fn();

vi.mock('pg', () => ({
  Pool: vi.fn().mockImplementation(function PoolMock() {
    return {
      connect: mockConnect,
      query: mockPoolQuery,
      end: mockEnd,
    };
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  setConfigCalls.length = 0;
  clientCounter = 0;
});

afterEach(() => {
  delete process.env.DATABASE_URL;
});

const ORG_A_USER = { userId: 'u-org-a', userEmail: 'operadora@org-a.example.com' };
const ORG_B_USER = { userId: 'u-org-b', userEmail: 'operadora@org-b.example.com' };

import { query, withTransaction, type DbUserContext } from '@/lib/db';

describe('DB — contexto de usuario por transacao (V2)', () => {
  it('query com contexto estabelece app.current_user_email dentro da transacao unica', async () => {
    process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
    await query('SELECT 1', [], ORG_A_USER);

    expect(mockConnect).toHaveBeenCalled();
    const emailCalls = setConfigCalls.filter((c) => c.sql.includes('app.current_user_email'));
    expect(emailCalls.length).toBe(1);
    expect(emailCalls[0].params[0]).toBe('operadora@org-a.example.com');
    const idCalls = setConfigCalls.filter((c) => c.sql.includes('app.current_user_id'));
    expect(idCalls[0].params[1]).toBe('u-org-a');
  });

  it('withTransaction estabelece o contexto para toda a transacao e nao ha vazamento entre requisicoes concorrentes', async () => {
    process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';

    const results = await Promise.all([
      withTransaction(async (client) => {
        await client.query('SELECT 1');
        return 'org-a';
      }, ORG_A_USER),
      withTransaction(async (client) => {
        await client.query('SELECT 1');
        return 'org-b';
      }, ORG_B_USER),
    ]);
    expect(results).toEqual(['org-a', 'org-b']);

    // Cada transacao usou seu proprio client e definiu apenas seu proprio email.
    const byClient = new Map<string, Set<string>>();
    for (const call of setConfigCalls) {
      if (!byClient.has(call.clientId)) byClient.set(call.clientId, new Set());
      for (const p of call.params as unknown[]) {
        if (typeof p === 'string' && p.includes('@')) byClient.get(call.clientId)!.add(p);
      }
    }
    expect(byClient.size).toBe(2);
    for (const emails of byClient.values()) {
      expect(emails.size).toBe(1); // um cliente nao carrega e-mails de duas requisicoes
    }

    const allEmails = [...byClient.values()].flatMap((s) => [...s]);
    expect(allEmails).toContain('operadora@org-a.example.com');
    expect(allEmails).toContain('operadora@org-b.example.com');
  });

  it('consulta sem contexto nao define app.current_user_* (operacao interna autorizada)', async () => {
    process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
    await query('SELECT 1');
    expect(setConfigCalls.length).toBe(0);
    expect(mockPoolQuery).toHaveBeenCalled();
  });

  it('contexto vazio nao estabelece configuracao', async () => {
    process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
    await query('SELECT 1', [], undefined as unknown as DbUserContext | string);
    await query(
      'SELECT 1',
      [],
      { userId: '', userEmail: '' } as unknown as DbUserContext | string
    );
    expect(setConfigCalls.length).toBe(0);
  });
});
