import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/db.ts', () => {
  const q = vi.fn();
  return {
    query: q,
    withTransaction: vi.fn(async (work: any) => work({ query: q })),
  };
});
vi.mock('@/lib/agenda-db.ts', () => ({ ensureAgendaTables: vi.fn() }));
vi.mock('@/lib/authz.ts', () => ({
  assertSession: vi.fn(),
  assertOrganization: vi.fn(),
  extractOrgIdFromBody: vi.fn((b: any) => b?.orgId || b?.organizationId || null),
  authErrorResponse: vi.fn((err: any) => ({
    status: err.statusCode || 500,
    json: async () => ({ error: err.message }),
  })),
  AuthError: class extends Error {
    statusCode: number;
    name = 'AuthError';
    constructor(m: string, c: number) { super(m); this.statusCode = c; }
  },
}));

import { query } from '@/lib/db';
import { assertSession, assertOrganization } from '@/lib/authz';
import { POST } from '@/app/api/agenda/debts/route';

const mockQuery = query as ReturnType<typeof vi.fn>;
const mockAssertSession = assertSession as ReturnType<typeof vi.fn>;
const mockAssertOrganization = assertOrganization as ReturnType<typeof vi.fn>;

const sessionUser = { userId: 'user-1', email: 'a@a.com' };
const orgA = { organizationId: 'org-a', organizationSlug: 'org-a', userRole: 'owner' };

function makePost(body: any) {
  return {
    json: async () => body,
  } as any;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAssertSession.mockResolvedValue(sessionUser);
  mockAssertOrganization.mockResolvedValue(orgA);
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
});

describe('agenda/debts — isolamento por organização (P4)', () => {
  it('usuário sem sessão → 401', async () => {
    mockAssertSession.mockRejectedValue({ name: 'AuthError', statusCode: 401, message: 'Não autenticado' });
    const res = await POST(makePost({ action: 'create_debt' }));
    expect(res.status).toBe(401);
  });

  it('cria débito vinculado à organização da sessão (nunca ao orgId do cliente)', async () => {
    mockQuery.mockResolvedValue({ rows: [{ id: 'debt-novo' }], rowCount: 1 });
    const res = await POST(makePost({
      action: 'create_debt',
      organizationId: 'org-b', // ignorado: cliente tenta forçar outra org
      clientName: 'Cliente X',
      description: 'Consulta',
      totalAmount: 150,
    }));
    expect(res.status).toBe(200);
    const insertCall = mockQuery.mock.calls.find((c: any) =>
      String(c[0]).includes('INSERT INTO debt_records')
    );
    expect(insertCall).toBeTruthy();
    expect(insertCall![1][0]).toBe('org-a'); // organização da sessão, não org-b do cliente
  });

  it('não confia em orgId do cliente nem usa fallback LIMIT 1', async () => {
    mockQuery.mockResolvedValue({ rows: [{ id: 'debt-novo' }], rowCount: 1 });
    await POST(makePost({
      action: 'create_debt',
      clientName: 'Cliente X',
      description: 'Consulta',
      totalAmount: 150,
    }));
    const insertCall = mockQuery.mock.calls.find((c: any) =>
      String(c[0]).includes('INSERT INTO debt_records')
    );
    expect(String(insertCall![0])).not.toContain('LIMIT 1');
    expect(insertCall![1][0]).toBe('org-a');
  });

  it('usuário da Org A não paga débito da Org B (acesso cruzado bloqueado) → 404', async () => {
    // débito pertence à org-b; sessão é org-a
    mockQuery.mockImplementation((sql: string, params: any[]) => {
      if (sql.includes('debt_records') && sql.includes('WHERE id = $1 AND organization_id = $2')) {
        return Promise.resolve({
          rows: params[1] === 'org-b'
            ? [{ total_amount: '200.00', paid_amount: '0.00' }]
            : [],
        });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    const res = await POST(makePost({
      action: 'pay_debt',
      debtId: '11111111-1111-1111-1111-111111111111',
      amount: 50,
    }));
    expect(res.status).toBe(404);
  });

  it('pagamento de débito da própria organização → 200 e update restrito à org', async () => {
    mockQuery.mockImplementation((sql: string, params: any[]) => {
      if (sql.includes('debt_records') && sql.includes('WHERE id = $1 AND organization_id = $2')) {
        return Promise.resolve({
          rows: [{ total_amount: '200.00', paid_amount: '0.00' }],
        });
      }
      if (sql.includes('INSERT INTO debt_payments')) {
        return Promise.resolve({ rows: [], rowCount: 1 });
      }
      if (sql.includes('UPDATE debt_records') && sql.includes('organization_id = $4')) {
        return Promise.resolve({ rows: [], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    const res = await POST(makePost({
      action: 'pay_debt',
      debtId: '11111111-1111-1111-1111-111111111111',
      amount: 100,
    }));
    expect(res.status).toBe(200);
    // verifica que o UPDATE filtra por organization_id da sessão
    const updateCall = mockQuery.mock.calls.find((c: any) =>
      String(c[0]).includes('UPDATE debt_records') && String(c[0]).includes('organization_id = $4')
    );
    expect(updateCall).toBeTruthy();
    expect(updateCall![0]).not.toContain('updated_at');
    expect(updateCall![1][3]).toBe('org-a');
  });

  it('débito não encontrado na própria organização → 404', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const res = await POST(makePost({
      action: 'pay_debt',
      debtId: '22222222-2222-2222-2222-222222222222',
      amount: 50,
    }));
    expect(res.status).toBe(404);
  });

  it('pagamento com valor negativo ou zero é rejeitado → 400', async () => {
    const res = await POST(makePost({
      action: 'pay_debt',
      debtId: '11111111-1111-1111-1111-111111111111',
      amount: -50,
    }));
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
