import { describe, it, expect, vi, beforeEach } from 'vitest';
import crypto from 'crypto';

vi.mock('@/lib/db.ts', () => ({
  query: vi.fn(),
}));

import { query } from '@/lib/db';
import { GET } from '@/app/api/agent-config/route';

const mockQuery = query as ReturnType<typeof vi.fn>;

function hashKey(key: string, salt = 'saltteste-n8n'): string {
  const derived = crypto.scryptSync(key, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function makeGetRequest(
  headers: Record<string, string>,
  url = 'http://localhost/api/agent-config'
) {
  return {
    headers: { get: (k: string) => headers[k] },
    cookies: { get: () => undefined },
    url,
  } as any;
}

const credOrgA = {
  id: 'cred-org-a',
  organization_id: 'org-a',
  name: 'n8n org-a',
  key_hash: hashKey('chave-n8n-a'),
  active: true,
  revoked_at: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockQuery.mockImplementation((sql: string) => {
    if (sql.includes('n8n_api_credentials')) {
      const activeCreds = [credOrgA].filter((c) => c.active && !c.revoked_at);
      return Promise.resolve({ rows: activeCreds });
    }
    if (sql.includes('ai_configurations') && sql.includes('INSERT')) {
      return Promise.resolve({
        rows: [{ organizationId: 'org-a', system_prompt: 'x' }],
      });
    }
    return Promise.resolve({ rows: [] });
  });
});

describe('agent-config — credencial n8n vinculada a organização (P1)', () => {
  it('n8n com credencial válida acessa apenas a organização vinculada (orgId igual) → 200', async () => {
    const req = makeGetRequest(
      { 'x-api-key': 'chave-n8n-a' },
      'http://localhost/api/agent-config?orgId=org-a'
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
  });

  it('n8n com orgId diferente da organização vinculada à credencial → 403 (acesso cruzado bloqueado)', async () => {
    const req = makeGetRequest(
      { 'x-api-key': 'chave-n8n-a' },
      'http://localhost/api/agent-config?orgId=org-b'
    );
    const res = await GET(req);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toContain('não tem acesso a esta organização');
  });

  it('credencial n8n revogada/inativa → 401', async () => {
    // O filtro SQL (active = true AND revoked_at IS NULL) exclui a credencial revogada.
    mockQuery.mockImplementation((sql: string) => {
      if (sql.includes('n8n_api_credentials')) {
        return Promise.resolve({ rows: [] }); // revogada: não retornada pelo filtro
      }
      return Promise.resolve({ rows: [] });
    });

    const req = makeGetRequest(
      { 'x-api-key': 'chave-n8n-a' },
      'http://localhost/api/agent-config?orgId=org-a'
    );
    const res = await GET(req);
    expect(res.status).toBe(401);
  });

  it('sem credencial n8n e sem sessão → 401', async () => {
    const req = makeGetRequest(
      {},
      'http://localhost/api/agent-config?orgId=org-a'
    );
    const res = await GET(req);
    expect(res.status).toBe(401);
  });

  it('chave n8n incorreta → 401', async () => {
    const req = makeGetRequest(
      { 'x-api-key': 'chave-errada' },
      'http://localhost/api/agent-config?orgId=org-a'
    );
    const res = await GET(req);
    expect(res.status).toBe(401);
  });
});
