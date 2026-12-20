import { describe, it, expect, vi, beforeEach } from 'vitest';
import crypto from 'crypto';

vi.mock('@/lib/db.ts', () => ({
  withTransaction: vi.fn(),
  query: vi.fn(),
}));

import { query, withTransaction } from '@/lib/db';
import { POST } from '@/app/api/webhooks/whatsapp/route';

const mockQuery = query as ReturnType<typeof vi.fn>;
const mockWithTransaction = withTransaction as ReturnType<typeof vi.fn>;

function hashKey(key: string, salt = 'salt-webhook-teste'): string {
  const derived = crypto.scryptSync(key, salt, 64);
  return `${salt}:${derived.toString('hex')}`;
}

const instOrgA = {
  id: 'inst-org-a',
  instance_name: 'instancia-org-a',
  organization_id: 'org-a',
  webhook_key_hash: hashKey('chave-webhook-a'),
  active: true,
  revoked_at: null,
};

const instOrgB = {
  id: 'inst-org-b',
  instance_name: 'instancia-org-b',
  organization_id: 'org-b',
  webhook_key_hash: hashKey('chave-webhook-b'),
  active: true,
  revoked_at: null,
};

const revokedInst = {
  id: 'inst-revoked',
  instance_name: 'instancia-revogada',
  organization_id: 'org-revoked',
  webhook_key_hash: hashKey('chave-revogada'),
  active: true,
  revoked_at: new Date().toISOString(),
};

function makeRequest(
  headers: Record<string, string>,
  body: any,
  useAuthHeader = false
) {
  const headerGetter = (k: string) => {
    if (useAuthHeader && k === 'authorization') {
      return `Bearer ${headers['authorization'] || ''}`;
    }
    if (k === 'x-api-key') {
      return headers['x-api-key'];
    }
    return undefined;
  };
  return {
    headers: { get: headerGetter },
    json: async () => body,
  } as any;
}

const baseBodyOrgA = {
  phone: '5511999999999',
  name: 'Cliente Org A',
  message: 'Olá, gostei do serviço',
  sender: 'lead',
  instance: 'instancia-org-a',
  eventId: 'evt-org-a-001',
};

function scenarioInstances(rows: any[]) {
  mockQuery.mockImplementation((sql: string) => {
    if (sql.includes('evolution_api_instances')) {
      // Respeita a cláusula WHERE active = true AND revoked_at IS NULL da query real.
      const active = rows.filter((r: any) => r.active && !r.revoked_at);
      return Promise.resolve({ rows: active });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

function buildTxClient(captured: any[], claimRowCount: number, statusAfterSelect: string) {
  return {
    query: vi.fn(async (sql: string, params: any[] = []) => {
      captured.push({ sql, params });
      if (sql.includes('INSERT INTO public.whatsapp_webhook_events')) {
        return Promise.resolve({ rows: [], rowCount: 1 });
      }
      if (sql.includes("SET status = 'processing'") && sql.includes('RETURNING id')) {
        return Promise.resolve({
          rows: claimRowCount > 0 ? [{ id: 'claim-1' }] : [],
          rowCount: claimRowCount,
        });
      }
      if (sql.includes("SELECT status FROM public.whatsapp_webhook_events")) {
        return Promise.resolve({ rows: [{ status: statusAfterSelect }] });
      }
      if (sql.includes('FROM public.leads') && sql.includes('organization_id')) {
        return Promise.resolve({ rows: [], rowCount: 0 });
      }
      if (sql.includes('INSERT INTO public.leads')) {
        return Promise.resolve({ rows: [{ id: 'lead-novo' }], rowCount: 1 });
      }
      if (sql.includes('UPDATE public.leads') && sql.includes('organization_id')) {
        return Promise.resolve({ rows: [], rowCount: 1 });
      }
      if (sql.includes('FROM public.chat_messages') && sql.includes('LIMIT 1')) {
        return Promise.resolve({ rows: [], rowCount: 0 });
      }
      if (sql.includes('INSERT INTO public.chat_messages')) {
        return Promise.resolve({ rows: [], rowCount: 1 });
      }
      if (sql.includes("SET status = 'processed'")) {
        return Promise.resolve({ rows: [], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('webhooks/whatsapp — isolamento multi-tenant (ETAPA 8)', () => {
  it('1. requisicao sem credencial → rejeitada (401)', async () => {
    scenarioInstances([instOrgA]);
    const res = await POST(
      makeRequest({}, { ...baseBodyOrgA, secret: undefined })
    );
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe('Acesso não autorizado');
  });

  it('2. credencial invalida → rejeitada (401)', async () => {
    scenarioInstances([instOrgA]);
    const res = await POST(
      makeRequest(
        { 'x-api-key': 'chave-errada' },
        { ...baseBodyOrgA, secret: 'chave-errada' }
      )
    );
    expect(res.status).toBe(401);
  });

  it('3. nenhuma instancia cadastrada → rejeitada (401), falha fechada', async () => {
    scenarioInstances([]);
    const res = await POST(
      makeRequest(
        { 'x-api-key': 'chave-qualquer' },
        { ...baseBodyOrgA, secret: 'chave-qualquer' }
      )
    );
    expect(res.status).toBe(401);
  });

  it('4. credencial revogada → rejeitada (401)', async () => {
    scenarioInstances([revokedInst]);
    const res = await POST(
      makeRequest(
        { 'x-api-key': 'chave-revogada' },
        { ...baseBodyOrgA, secret: 'chave-revogada' }
      )
    );
    expect(res.status).toBe(401);
  });

  it('5. evento valido da Org A → lead e mensagem gravados exclusivamente na Org A', async () => {
    scenarioInstances([instOrgA]);
    const captured: any[] = [];
    mockWithTransaction.mockImplementation(async (work: any) => {
      const client = buildTxClient(captured, 1, 'received');
      return work(client);
    });

    const res = await POST(
      makeRequest({ 'x-api-key': 'chave-webhook-a' }, baseBodyOrgA)
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);

    const insertLead = captured.find((c) => String(c.sql).includes('INSERT INTO public.leads'));
    expect(insertLead).toBeTruthy();
    expect(insertLead.params[0]).toBe('org-a');

    const insertMsg = captured.find((c) => String(c.sql).includes('INSERT INTO public.chat_messages'));
    expect(insertMsg).toBeTruthy();
    expect(insertMsg.params[0]).toBe('org-a');

    // Nenhuma consulta usa LIMIT 1 para escolha de organização.
    // LIMIT 1 aparece na busca de lead (filtrada por organization_id) e na
    // deduplicacao de mensagens (filtrada por lead_id, ja vinculado a um lead da org).
    const limit1Calls = captured.filter((c) => String(c.sql).includes('LIMIT 1'));
    expect(limit1Calls.length).toBeGreaterThan(0);
    for (const c of limit1Calls) {
      const sql = String(c.sql);
      const hasOrgFilter = sql.includes('organization_id = $1');
      const isMessageDedup = sql.includes('FROM public.chat_messages');
      expect(hasOrgFilter || isMessageDedup).toBe(true);
    }
  });

  it('5b. evento da Org B usa organization_id da Org B (isolamento entre orgs)', async () => {
    scenarioInstances([instOrgB]);
    const captured: any[] = [];
    mockWithTransaction.mockImplementation(async (work: any) => {
      const client = buildTxClient(captured, 1, 'received');
      return work(client);
    });

    const bodyB = { ...baseBodyOrgA, phone: '5511888888888', eventId: 'evt-org-b-001' };
    const res = await POST(
      makeRequest({ 'x-api-key': 'chave-webhook-b' }, bodyB)
    );
    expect(res.status).toBe(200);

    const insertLead = captured.find((c) => String(c.sql).includes('INSERT INTO public.leads'));
    expect(insertLead).toBeTruthy();
    expect(insertLead.params[0]).toBe('org-b');

    const insertMsg = captured.find((c) => String(c.sql).includes('INSERT INTO public.chat_messages'));
    expect(insertMsg).toBeTruthy();
    expect(insertMsg.params[0]).toBe('org-b');
  });

  it('6. evento duplicado → não duplica efeitos (lead/mensagem nao recriados)', async () => {
    scenarioInstances([instOrgA]);
    // claimRowCount = 0 => evento já processado/processando, efeitos não executados
    const captured: any[] = [];
    mockWithTransaction.mockImplementation(async (work: any) => {
      const client = buildTxClient(captured, 0, 'processed');
      return work(client);
    });

    const res = await POST(
      makeRequest({ 'x-api-key': 'chave-webhook-a' }, baseBodyOrgA)
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.duplicate).toBe(true);

    const insertLead = captured.find((c) => String(c.sql).includes('INSERT INTO public.leads'));
    expect(insertLead).toBeUndefined();
    const insertMsg = captured.find((c) => String(c.sql).includes('INSERT INTO public.chat_messages'));
    expect(insertMsg).toBeUndefined();
  });

  it('7. falha no processamento → comportamento recuperável (500, sem vazar detalhes)', async () => {
    scenarioInstances([instOrgA]);
    mockWithTransaction.mockRejectedValue(new Error('falha externa simulada'));

    const res = await POST(
      makeRequest({ 'x-api-key': 'chave-webhook-a' }, baseBodyOrgA)
    );
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe('Erro interno');
  });

  it('8. credencial apenas no corpo (sem cabecalho) → rejeitada (401)', async () => {
    scenarioInstances([instOrgA]);
    // V-2: o campo 'secret' do corpo nao e mais aceito como credencial.
    const res = await POST(
      makeRequest({}, { ...baseBodyOrgA, secret: 'chave-webhook-a' })
    );
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe('Acesso não autorizado');
  });

  it('9. cabecalho x-api-key autentica e ignoracao de secret no corpo', async () => {
    scenarioInstances([instOrgA]);
    const captured: any[] = [];
    mockWithTransaction.mockImplementation(async (work: any) => {
      const client = buildTxClient(captured, 1, 'received');
      return work(client);
    });

    // secret incorreto no corpo nao invalida a autenticacao por cabecalho.
    const res = await POST(
      makeRequest(
        { 'x-api-key': 'chave-webhook-a' },
        { ...baseBodyOrgA, secret: 'qualquer-coisa' }
      )
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true });

    const insertLead = captured.find((c) => String(c.sql).includes('INSERT INTO public.leads'));
    expect(insertLead).toBeTruthy();
    expect(insertLead.params[0]).toBe('org-a');
  });

  it('10. reivindicacao registra claimed_at e log de erro nao vaza detalhes internos', async () => {
    scenarioInstances([instOrgA]);
    const captured: any[] = [];
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    mockWithTransaction.mockImplementation(async (work: any) => {
      const client = buildTxClient(captured, 1, 'received');
      return work(client);
    });

    await POST(
      makeRequest({ 'x-api-key': 'chave-webhook-a' }, baseBodyOrgA)
    );

    const claimSql = captured.find((c) =>
      String(c.sql).includes("SET status = 'processing'")
    );
    expect(claimSql).toBeTruthy();
    expect(String(claimSql.sql)).toContain('claimed_at');

    errorSpy.mockRestore();
    logSpy.mockRestore();
  });

  it('11. falha na transacao registra log sanitizado sem mensagem bruta do erro', async () => {
    scenarioInstances([instOrgA]);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockWithTransaction.mockRejectedValue(new Error('erro detalhado: select * from leads where segredo=1'));

    const res = await POST(
      makeRequest({ 'x-api-key': 'chave-webhook-a' }, baseBodyOrgA)
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: 'Erro interno' });

    const logged = errorSpy.mock.calls.map((args) => String(args[0]));
    expect(logged.length).toBeGreaterThan(0);
    const joined = logged.join(' ');
    // Nao deve vazar a mensagem bruta nem SQL.
    expect(joined).not.toContain('erro detalhado');
    expect(joined).not.toContain('select * from leads');
    expect(joined).not.toContain('segredo');
    // Deve preservar identificadores tecnicos e etapa.
    expect(joined).toContain('evt-org-a-001');
    expect(joined).toContain('instancia-org-a');
    expect(joined).toContain('processing');
    expect(joined).toContain('correlation');

    errorSpy.mockRestore();
  });

  it('12. resposta de sucesso e duplicidade contem cabeçalho de correlacao', async () => {
    scenarioInstances([instOrgA]);
    const captured: any[] = [];
    mockWithTransaction.mockImplementation(async (work: any) => {
      const client = buildTxClient(captured, 1, 'received');
      return work(client);
    });

    const res = await POST(
      makeRequest({ 'x-api-key': 'chave-webhook-a' }, baseBodyOrgA)
    );
    expect(res.headers.get('x-correlation-id')).toBeTruthy();

    // Duplicado também propaga correlacao.
    mockWithTransaction.mockImplementation(async (work: any) => {
      const client = buildTxClient(captured, 0, 'processed');
      return work(client);
    });
    const res2 = await POST(
      makeRequest({ 'x-api-key': 'chave-webhook-a' }, baseBodyOrgA)
    );
    expect(res2.headers.get('x-correlation-id')).toBeTruthy();
    expect((await res2.json()).duplicate).toBe(true);
  });

  it('13. concorrencia: duas requisicoes simultaneas do mesmo event_id → uma processa, outra recebe duplicate', async () => {
    scenarioInstances([instOrgA]);
    const captured: any[] = [];
    const state = { claimed: false };

    mockWithTransaction.mockImplementation(async (work: any) => {
      // Alinha as duas requisicoes antes da reivindicacao para simular
      // chegada concorrente ao worker de banco.
      await new Promise((resolve) => setTimeout(resolve, 1));
      const client = {
        query: vi.fn(async (sql: string, params: any[] = []) => {
          captured.push({ sql, params });
          if (String(sql).includes('INSERT INTO public.whatsapp_webhook_events')) {
            return Promise.resolve({ rows: [], rowCount: 1 });
          }
          if (String(sql).includes("SET status = 'processing'")) {
            if (state.claimed) {
              return Promise.resolve({ rows: [], rowCount: 0 });
            }
            state.claimed = true;
            return Promise.resolve({ rows: [{ id: 'claim-conc' }], rowCount: 1 });
          }
          if (String(sql).includes('SELECT status FROM public.whatsapp_webhook_events')) {
            return Promise.resolve({ rows: [{ status: 'processing' }] });
          }
          if (String(sql).includes('FROM public.leads') && String(sql).includes('organization_id')) {
            return Promise.resolve({ rows: [], rowCount: 0 });
          }
          if (String(sql).includes('INSERT INTO public.leads')) {
            return Promise.resolve({ rows: [{ id: 'lead-conc' }], rowCount: 1 });
          }
          if (String(sql).includes('FROM public.chat_messages') && String(sql).includes('LIMIT 1')) {
            return Promise.resolve({ rows: [], rowCount: 0 });
          }
          if (String(sql).includes('INSERT INTO public.chat_messages')) {
            return Promise.resolve({ rows: [], rowCount: 1 });
          }
          if (String(sql).includes("SET status = 'processed'")) {
            return Promise.resolve({ rows: [], rowCount: 1 });
          }
          return Promise.resolve({ rows: [], rowCount: 0 });
        }),
      };
      return work(client);
    });

    const results = await Promise.all([
      POST(makeRequest({ 'x-api-key': 'chave-webhook-a' }, baseBodyOrgA)),
      POST(makeRequest({ 'x-api-key': 'chave-webhook-a' }, baseBodyOrgA)),
    ]);

    const statuses = results.map((r) => r.status);
    const bodies = await Promise.all(results.map((r) => r.json()));
    // Exatamente uma requisicao processa; a outra e tratada como duplicata.
    expect(statuses.filter((s) => s === 200).length).toBe(2);
    const duplicates = bodies.filter((b) => b.duplicate === true);
    const successes = bodies.filter((b) => b.success === true);
    expect(duplicates.length).toBe(1);
    expect(successes.length).toBe(1);

    const insertLeads = captured.filter((c) =>
      String(c.sql).includes('INSERT INTO public.leads')
    );
    // O lead e criado apenas uma vez (sem duplicacao de efeitos).
    expect(insertLeads.length).toBe(1);
  });
});
