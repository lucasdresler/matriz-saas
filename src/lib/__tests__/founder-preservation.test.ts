import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/db.ts', () => ({ query: vi.fn() }));

import { query } from '@/lib/db';
import { hashPassword } from '@/lib/auth';
import { POST as loginPost } from '@/app/api/auth/login/route';

const mockQuery = query as ReturnType<typeof vi.fn>;

function makeLoginRequest(body: any, hostname = 'localhost') {
  return {
    json: async () => body,
    nextUrl: { hostname },
    cookies: { get: () => undefined, set: () => undefined },
  } as any;
}

const savedEnv: Record<string, string | undefined> = {};
const masterEmail = 'fundador@agillex.exemplo.br';
const masterPass = 'SenhaForteFundador!x9';
const existingFounderId = '11111111-1111-1111-1111-111111111111';

function selectRows(rows: any[]) {
  mockQuery.mockImplementation((sql: string) => {
    if (String(sql).includes('FROM auth.users')) {
      return Promise.resolve({ rows });
    }
    return Promise.resolve({ rows: [] });
  });
}

function upsertCallParam0(): any {
  const calls = mockQuery.mock.calls as Array<[string, any[]]>;
  for (let i = calls.length - 1; i >= 0; i--) {
    const sql = String(calls[i][0]);
    if (sql.includes('INSERT INTO auth.users') && sql.includes('ON CONFLICT (email)')) {
      return calls[i][1][0];
    }
  }
  return null;
}

function upsertCallParam4(): any {
  const calls = mockQuery.mock.calls as Array<[string, any[]]>;
  for (let i = calls.length - 1; i >= 0; i--) {
    const sql = String(calls[i][0]);
    if (sql.includes('INSERT INTO auth.users') && sql.includes('ON CONFLICT (email)')) {
      return calls[i][1][4];
    }
  }
  return null;
}

beforeEach(() => {
  vi.clearAllMocks();
  savedEnv.ADMIN_EMAIL = process.env.ADMIN_EMAIL;
  savedEnv.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
  delete process.env.ADMIN_EMAIL;
  delete process.env.ADMIN_PASSWORD;
  process.env.ADMIN_EMAIL = masterEmail;
  process.env.ADMIN_PASSWORD = masterPass;
});

afterEach(() => {
  vi.restoreAllMocks();
  if (savedEnv.ADMIN_EMAIL === undefined) delete process.env.ADMIN_EMAIL;
  else process.env.ADMIN_EMAIL = savedEnv.ADMIN_EMAIL;
  if (savedEnv.ADMIN_PASSWORD === undefined) delete process.env.ADMIN_PASSWORD;
  else process.env.ADMIN_PASSWORD = savedEnv.ADMIN_PASSWORD;
});

describe('auth/login — fundador (preservacao de identidade)', () => {
  it('primeiro login com ADMIN_EMAIL cria a conta do fundador (super_admin) sem duplicar', async () => {
    selectRows([]);
    const res = await loginPost(makeLoginRequest({ email: masterEmail, password: masterPass }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.user.role).toBe('super_admin');
    expect(body.user.email).toBe(masterEmail.toLowerCase());
    const id = upsertCallParam0();
    expect(id).toBeTruthy();
    expect(String(id)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  });

  it('login subsequente preserva o identificador existente (nao cria segunda conta)', async () => {
    const antigoHash = hashPassword('senha-antiga-do-fundador');
    selectRows([{ id: existingFounderId, email: masterEmail, password_hash: antigoHash, name: 'Fundador', role: 'member', must_change_password: false }]);
    const res = await loginPost(makeLoginRequest({ email: masterEmail, password: masterPass }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.user.role).toBe('super_admin');
    // Identificador interno eh preservado (ON CONFLICT por e-mail nao altera o id).
    expect(upsertCallParam0()).toBe(existingFounderId);
    // Privilegio de super_admin eh reafirmado.
    expect(upsertCallParam4()).toBe('super_admin');
  });

  it('nao autentica conta ficticia com a senha do fundador (e-mail diferente nao e fundador)', async () => {
    selectRows([]);
    const res = await loginPost(makeLoginRequest({ email: 'cliente@exemplo.com.br', password: masterPass }));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toContain('incorretos');
  });

  it('nao cria segunda identidade de fundador quando o e-mail do admin ja pertence a um usuario comum', async () => {
    selectRows([{ id: '22222222-2222-2222-2222-222222222222', email: masterEmail, password_hash: hashPassword('outra-senha'), name: 'Usuario Comum', role: 'member', must_change_password: false }]);
    const res = await loginPost(makeLoginRequest({ email: masterEmail, password: masterPass }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user.role).toBe('super_admin');
    // O identificador do cadastro existente e mantido, nao gerado de novo.
    expect(upsertCallParam0()).toBe('22222222-2222-2222-2222-222222222222');
  });

  it('autenticacao normal de usuario comum continua preservada', async () => {
    const hash = hashPassword('SenhaUsuario123!');
    selectRows([{ id: 'u-1', email: 'user@ex.com.br', password_hash: hash, name: 'Usuario', role: 'member', must_change_password: false }]);
    const res = await loginPost(makeLoginRequest({ email: 'user@ex.com.br', password: 'SenhaUsuario123!' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.user.role).toBe('member');
  });
});
