import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/db.ts', () => ({ query: vi.fn() }));
vi.mock(import('@/lib/auth'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    verifySessionToken: vi.fn(),
  };
});

import { query } from '@/lib/db';
import { hashPassword, verifySessionToken } from '@/lib/auth';
import { POST as loginPost } from '@/app/api/auth/login/route';
import { POST as changePasswordPost } from '@/app/api/auth/change-password/route';

const mockQuery = query as ReturnType<typeof vi.fn>;
const mockVerifySessionToken = verifySessionToken as ReturnType<typeof vi.fn>;

function makeLoginRequest(body: any, hostname = 'localhost') {
  return {
    json: async () => body,
    nextUrl: { hostname },
    cookies: { get: () => undefined, set: () => undefined },
  } as any;
}

function makeChangePasswordRequest(body: any, token: string) {
  return {
    cookies: { get: (name: string) => (name === 'agillex_session' ? { value: token } : undefined) },
    json: async () => body,
  } as any;
}

const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  vi.clearAllMocks();
  savedEnv.ADMIN_EMAIL = process.env.ADMIN_EMAIL;
  savedEnv.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
  delete process.env.ADMIN_EMAIL;
  delete process.env.ADMIN_PASSWORD;
  mockVerifySessionToken.mockResolvedValue({ userId: 'u-1', email: 'usuario@exemplo.com.br', name: 'Usuário', role: 'member' });
});

afterEach(() => {
  vi.restoreAllMocks();
  if (savedEnv.ADMIN_EMAIL === undefined) delete process.env.ADMIN_EMAIL;
  else process.env.ADMIN_EMAIL = savedEnv.ADMIN_EMAIL;
  if (savedEnv.ADMIN_PASSWORD === undefined) delete process.env.ADMIN_PASSWORD;
  else process.env.ADMIN_PASSWORD = savedEnv.ADMIN_PASSWORD;
});

describe('auth/login — ausência de login administrativo por senha fixa', () => {
  const masterEmail = 'admin@exemplo.com.br';
  const masterPass = 'SenhaForteAdmin123!';

  it('não autentica admin por senha fixa quando ADMIN_EMAIL/ADMIN_PASSWORD ausentes → 401', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const res = await loginPost(makeLoginRequest({ email: masterEmail, password: masterPass }));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toContain('incorretos');
  });

  it('não faz bypass de admin: e-mail diferente com a senha do admin não entra → 401', async () => {
    process.env.ADMIN_EMAIL = masterEmail;
    process.env.ADMIN_PASSWORD = masterPass;
    mockQuery.mockResolvedValue({ rows: [] });
    const res = await loginPost(makeLoginRequest({ email: 'outro@exemplo.com.br', password: masterPass }));
    expect(res.status).toBe(401);
  });

  it('usuário real no banco com senha correta → 200 (autenticação normal preservada)', async () => {
    const pwdHash = hashPassword('SenhaUsuario123!');
    mockQuery.mockResolvedValue({
      rows: [{ id: 'u-1', email: 'user@ex.com.br', password_hash: pwdHash, name: 'Usuário', role: 'member', must_change_password: false }],
    });
    const res = await loginPost(makeLoginRequest({ email: 'user@ex.com.br', password: 'SenhaUsuario123!' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.user.role).toBe('member');
  });

  it('usuário real com senha incorreta → 401', async () => {
    const pwdHash = hashPassword('SenhaUsuario123!');
    mockQuery.mockResolvedValue({
      rows: [{ id: 'u-1', email: 'user@ex.com.br', password_hash: pwdHash, name: 'Usuário', role: 'member', must_change_password: false }],
    });
    const res = await loginPost(makeLoginRequest({ email: 'user@ex.com.br', password: 'SenhaErrada!' }));
    expect(res.status).toBe(401);
  });
});

describe('auth/change-password — ausência de bypass na troca de senha', () => {
  const userEmail = 'usuario@exemplo.com.br';
  const currentPassword = 'SenhaAtual123!';
  const newPassword = 'NovaSenha456!';
  let currentHash: string;
  let token: string;

  beforeEach(async () => {
    currentHash = hashPassword(currentPassword);
    mockQuery.mockResolvedValue({ rows: [{ id: 'u-1', email: userEmail, password_hash: currentHash, name: 'Usuário', role: 'member' }] });
    token = 'session.token';
  });

  it('troca senha com senha atual correta → 200', async () => {
    const res = await changePasswordPost(makeChangePasswordRequest({ currentPassword, newPassword, confirmPassword: newPassword }, token));
    expect(res.status).toBe(200);
    const updateCall = mockQuery.mock.calls.find((c: any) => String(c[0]).includes('UPDATE auth.users'));
    expect(updateCall).toBeTruthy();
    expect(updateCall![1][1]).toBe(userEmail);
  });

  it('rejeita senha atual incorreta → 400 (sem bypass)', async () => {
    const res = await changePasswordPost(makeChangePasswordRequest({ currentPassword: 'SenhaErrada!', newPassword, confirmPassword: newPassword }, token));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('Senha atual incorreta');
  });

  it('não faz bypass via ADMIN_EMAIL/ADMIN_PASSWORD: senha incorreta rejeitada mesmo com credenciais admin definidas', async () => {
    process.env.ADMIN_EMAIL = userEmail;
    process.env.ADMIN_PASSWORD = currentPassword;
    // Senha atual incorreta: verifyPassword (real) retorna false e não existe
    // nenhum fallback de admin no código.
    const res = await changePasswordPost(makeChangePasswordRequest({ currentPassword: 'SenhaErrada!', newPassword, confirmPassword: newPassword }, token));
    expect(res.status).toBe(400);
  });

  it('usuário não encontrado no banco → 401 (nenhum cadastro implícito)', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const res = await changePasswordPost(makeChangePasswordRequest({ currentPassword, newPassword, confirmPassword: newPassword }, token));
    expect(res.status).toBe(401);
  });

  it('exige confirmação de senha', async () => {
    const res = await changePasswordPost(makeChangePasswordRequest({ currentPassword, newPassword, confirmPassword: 'Outra!' }, token));
    expect(res.status).toBe(400);
  });
});
