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
import { POST as changePasswordPost } from '@/app/api/auth/change-password/route';

const mockQuery = query as ReturnType<typeof vi.fn>;
const mockVerifySessionToken = verifySessionToken as ReturnType<typeof vi.fn>;

function makeChangePasswordRequest(body: any, token = 'session.token') {
  return {
    cookies: { get: (name: string) => (name === 'agillex_session' ? { value: token } : undefined) },
    json: async () => body,
  } as any;
}

const savedEnv: Record<string, string | undefined> = {};
const founderEmail = 'fundador@agillex.exemplo.br';
const founderPass = 'SenhaForteFundador!x9';
const newPass = 'NovaSenhaForte@2026';

beforeEach(() => {
  vi.clearAllMocks();
  savedEnv.ADMIN_EMAIL = process.env.ADMIN_EMAIL;
  savedEnv.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
  delete process.env.ADMIN_EMAIL;
  delete process.env.ADMIN_PASSWORD;
  process.env.ADMIN_EMAIL = founderEmail;
  process.env.ADMIN_PASSWORD = founderPass;
  mockVerifySessionToken.mockResolvedValue({ userId: 'u-fundador', email: founderEmail, name: 'Fundador', role: 'super_admin' });
});

afterEach(() => {
  vi.restoreAllMocks();
  if (savedEnv.ADMIN_EMAIL === undefined) delete process.env.ADMIN_EMAIL;
  else process.env.ADMIN_EMAIL = savedEnv.ADMIN_EMAIL;
  if (savedEnv.ADMIN_PASSWORD === undefined) delete process.env.ADMIN_PASSWORD;
  else process.env.ADMIN_PASSWORD = savedEnv.ADMIN_PASSWORD;
});

function updateCallParams(): any[] | null {
  const calls = mockQuery.mock.calls as Array<[string, any[]]>;
  for (let i = calls.length - 1; i >= 0; i--) {
    const sql = String(calls[i][0]);
    if (sql.includes('UPDATE auth.users') && sql.includes('SET password_hash')) {
      return calls[i][1];
    }
  }
  return null;
}

describe('auth/change-password — fundador (invalida e recria credencial sem excluir cadastro)', () => {
  it('fundador troca senha com senha atual correta -> 200, atualiza apenas o hash (cadastro preservado)', async () => {
    const currentHash = hashPassword(founderPass);
    mockQuery.mockResolvedValue({ rows: [{ id: 'u-fundador', email: founderEmail, password_hash: currentHash, name: 'Fundador', role: 'super_admin' }] });
    const res = await changePasswordPost(makeChangePasswordRequest({ currentPassword: founderPass, newPassword: newPass, confirmPassword: newPass }));
    expect(res.status).toBe(200);
    const params = updateCallParams();
    expect(params).toBeTruthy();
    expect(params![1]).toBe(founderEmail.toLowerCase());
    expect(params![0]).not.toBe(currentHash);
  });

  it('rejeita senha atual incorreta -> 400 (credencial nao e invalidada)', async () => {
    const currentHash = hashPassword(founderPass);
    mockQuery.mockResolvedValue({ rows: [{ id: 'u-fundador', email: founderEmail, password_hash: currentHash, name: 'Fundador', role: 'super_admin' }] });
    const res = await changePasswordPost(makeChangePasswordRequest({ currentPassword: 'SenhaErrada!', newPassword: newPass, confirmPassword: newPass }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('Senha atual incorreta');
    const params = updateCallParams();
    expect(params).toBeNull();
  });

  it('usuario nao encontrado no banco -> 401 (nenhum cadastro implicito)', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const res = await changePasswordPost(makeChangePasswordRequest({ currentPassword: founderPass, newPassword: newPass, confirmPassword: newPass }));
    expect(res.status).toBe(401);
  });

  it('exige confirmacao de senha', async () => {
    const currentHash = hashPassword(founderPass);
    mockQuery.mockResolvedValue({ rows: [{ id: 'u-fundador', email: founderEmail, password_hash: currentHash, name: 'Fundador', role: 'super_admin' }] });
    const res = await changePasswordPost(makeChangePasswordRequest({ currentPassword: founderPass, newPassword: newPass, confirmPassword: 'Outra!' }));
    expect(res.status).toBe(400);
  });

  it('nao permite reset de senha do fundador por outra identidade (sessao autenticada e do proprio email)', async () => {
    // A troca de senha e escopada ao e-mail da sessao; nao ha bypass por ADMIN_EMAIL/ADMIN_PASSWORD.
    mockVerifySessionToken.mockResolvedValue({ userId: 'u-outro', email: 'cliente@exemplo.com.br', name: 'Cliente', role: 'member' });
    const currentHash = hashPassword(founderPass);
    mockQuery.mockResolvedValue({ rows: [{ id: 'u-outro', email: 'cliente@exemplo.com.br', password_hash: currentHash, name: 'Cliente', role: 'member' }] });
    const res = await changePasswordPost(makeChangePasswordRequest({ currentPassword: founderPass, newPassword: newPass, confirmPassword: newPass }));
    expect(res.status).toBe(200);
    // Apenas o cadastro da sessao (cliente) e alterado, nunca o fundador por outro e-mail.
    const params = updateCallParams();
    expect(params![1]).toBe('cliente@exemplo.com.br');
  });
});
