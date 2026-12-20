import { describe, it, expect, vi, beforeEach } from 'vitest';

import { requireEnv, optionalEnv } from '@/lib/env';

beforeEach(() => {
  vi.resetAllMocks();
  delete process.env.ASAAS_WEBHOOK_TOKEN;
  delete process.env.API_SECRET_KEY;
  delete process.env.ASAAS_ENVIRONMENT;
});

describe('requireEnv', () => {
  it('lança erro quando a variável obrigatória não está definida', () => {
    expect(() => requireEnv('ASAAS_WEBHOOK_TOKEN')).toThrow(
      /Variável de ambiente obrigatória não definida/
    );
  });

  it('retorna o valor quando a variável está definida', () => {
    process.env.API_SECRET_KEY = 'chave-teste-123';
    expect(requireEnv('API_SECRET_KEY')).toBe('chave-teste-123');
  });
});

describe('optionalEnv', () => {
  it('retorna undefined quando a variável não está definida', () => {
    expect(optionalEnv('NAO_EXISTE')).toBeUndefined();
  });

  it('retorna o valor quando definido', () => {
    process.env.ASAAS_ENVIRONMENT = 'sandbox';
    expect(optionalEnv('ASAAS_ENVIRONMENT')).toBe('sandbox');
  });
});
