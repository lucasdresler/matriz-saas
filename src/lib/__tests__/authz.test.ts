import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock dos módulos de dependência (caminho absoluto para garantir interceptação)
vi.mock('@/lib/db.ts', () => ({
  query: vi.fn(),
}));
vi.mock('@/lib/session.ts', () => ({
  getSession: vi.fn(),
}));

import { query } from '@/lib/db';
import { getSession } from '@/lib/session';
import {
  assertSession,
  assertOrganization,
  authErrorResponse,
  AuthError,
} from '@/lib/authz';

const mockQuery = query as ReturnType<typeof vi.fn>;
const mockGetSession = getSession as ReturnType<typeof vi.fn>;

function makeRequest(cookieValue?: string) {
  return {
    cookies: {
      get: (name: string) => {
        if (name === 'agillex_session') {
          return cookieValue ? { value: cookieValue } : undefined;
        }
        return undefined;
      },
    },
  } as any;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('assertSession', () => {
  it('lança 401 quando não há cookie de sessão', async () => {
    mockGetSession.mockResolvedValue(null);
    const req = makeRequest();
    await expect(assertSession(req)).rejects.toMatchObject({
      name: 'AuthError',
      statusCode: 401,
      message: 'Não autenticado',
    });
  });

  it('retorna a sessão quando o cookie é válido', async () => {
    mockGetSession.mockResolvedValue({
      userId: 'user-1',
      email: 'user@example.com',
      role: 'owner',
    });
    const req = makeRequest('valid-token');
    const session = await assertSession(req);
    expect(session.userId).toBe('user-1');
  });
});

describe('assertOrganization', () => {
  const userId = 'user-1';

  it('retorna 403 quando o usuário não é membro de nenhuma organização', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    await expect(assertOrganization(userId)).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it('retorna 403 quando o usuário tem múltiplas organizações e não informa qual usar', async () => {
    mockQuery.mockResolvedValue({
      rows: [
        { organization_id: 'org-a', role: 'owner', slug: 'org-a' },
        { organization_id: 'org-b', role: 'member', slug: 'org-b' },
      ],
    });
    await expect(assertOrganization(userId)).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it('bloqueia acesso cruzado quando o orgId informado não pertence ao usuário', async () => {
    mockQuery.mockResolvedValue({
      rows: [
        { organization_id: 'org-a', role: 'owner', slug: 'org-a' },
      ],
    });
    await expect(
      assertOrganization(userId, 'org-b')
    ).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it('retorna a organização quando o usuário tem apenas uma', async () => {
    mockQuery.mockResolvedValue({
      rows: [
        { organization_id: 'org-a', role: 'owner', slug: 'org-a' },
      ],
    });
    const org = await assertOrganization(userId);
    expect(org.organizationId).toBe('org-a');
    expect(org.organizationSlug).toBe('org-a');
    expect(org.userRole).toBe('owner');
  });

  it('retorna a organização explicitamente informada quando o usuário é membro', async () => {
    mockQuery.mockResolvedValue({
      rows: [
        { organization_id: 'org-a', role: 'owner', slug: 'org-a' },
        { organization_id: 'org-b', role: 'member', slug: 'org-b' },
      ],
    });
    const org = await assertOrganization(userId, 'org-b');
    expect(org.organizationId).toBe('org-b');
  });
});

describe('authErrorResponse', () => {
  it('mapeia AuthError para status 401', () => {
    const res = authErrorResponse(new AuthError('Não autenticado', 401));
    expect(res.status).toBe(401);
  });

  it('mapeia AuthError para status 403', () => {
    const res = authErrorResponse(new AuthError('Não é membro', 403));
    expect(res.status).toBe(403);
  });
});
