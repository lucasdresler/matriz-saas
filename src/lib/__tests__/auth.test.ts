import { describe, it, expect, vi, beforeEach } from 'vitest';

import { generateTemporaryPassword } from '@/lib/auth';

beforeEach(() => {
  vi.resetAllMocks();
  delete process.env.DEFAULT_TRIAL_PASSWORD;
});

describe('generateTemporaryPassword', () => {
  it('não retorna a senha default fraca "mudar123" quando a env não está definida', () => {
    const pwd = generateTemporaryPassword();
    expect(pwd).not.toBe('mudar123');
    expect(pwd.length).toBeGreaterThanOrEqual(8);
  });

  it('retorna um valor diferente a cada chamada (alta entropia)', () => {
    const pwd1 = generateTemporaryPassword();
    const pwd2 = generateTemporaryPassword();
    expect(pwd1).not.toBe(pwd2);
  });

  it('usa o valor de DEFAULT_TRIAL_PASSWORD quando definido', () => {
    process.env.DEFAULT_TRIAL_PASSWORD = 'SenhaForte123!';
    const pwd = generateTemporaryPassword();
    expect(pwd).toBe('SenhaForte123!');
  });
});
