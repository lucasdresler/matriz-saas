import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { requireEnv } from '@/lib/env';

describe('Init blocked — fail-closed when mandatory secrets missing', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    delete process.env.AUTH_SECRET;
    delete process.env.API_SECRET_KEY;
    delete process.env.ADMIN_EMAIL;
    delete process.env.ADMIN_PASSWORD;
    delete process.env.DATABASE_URL;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('requireEnv throws when AUTH_SECRET is not defined', () => {
    expect(() => requireEnv('AUTH_SECRET')).toThrow(
      'Variável de ambiente obrigatória não definida: AUTH_SECRET'
    );
  });

  it('requireEnv throws when API_SECRET_KEY is not defined', () => {
    expect(() => requireEnv('API_SECRET_KEY')).toThrow(
      'Variável de ambiente obrigatória não definida: API_SECRET_KEY'
    );
  });

  it('requireEnv throws when DATABASE_URL is not defined', () => {
    expect(() => requireEnv('DATABASE_URL')).toThrow(
      'Variável de ambiente obrigatória não definida: DATABASE_URL'
    );
  });

  it('requireEnv throws when ADMIN_EMAIL is not defined', () => {
    expect(() => requireEnv('ADMIN_EMAIL')).toThrow(
      'Variável de ambiente obrigatória não definida: ADMIN_EMAIL'
    );
  });

  it('requireEnv throws when ADMIN_PASSWORD is not defined', () => {
    expect(() => requireEnv('ADMIN_PASSWORD')).toThrow(
      'Variável de ambiente obrigatória não definida: ADMIN_PASSWORD'
    );
  });
});