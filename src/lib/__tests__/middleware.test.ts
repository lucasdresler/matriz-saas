import { describe, it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import proxy, { config } from '@/proxy';

describe('V3 — Middleware Next.js (proxy)', () => {
  it('exporta o handler proxy como default e config de matcher', () => {
    expect(typeof proxy).toBe('function');
    expect(Array.isArray(config.matcher)).toBe(true);
    expect(config.matcher.length).toBeGreaterThan(0);
  });

  it('rota administrativa sem sessao retorna 401 (acesso anonimo bloqueado)', async () => {
    const req = new NextRequest('http://localhost/api/leads', {
      method: 'GET',
      headers: { 'content-type': 'application/json' },
    });
    const res = await proxy(req);
    expect(res.status).toBe(401);
  });

  it('rota administrativa com sessao valida nao e bloqueada pelo middleware (nao e 401)', async () => {
    const { signSessionToken, SESSION_COOKIE_NAME } = await import('@/lib/auth');
    const token = await signSessionToken({
      userId: 'u-1',
      email: 'owner@a.com',
      role: 'owner',
      name: 'Owner',
    });
    const req = new NextRequest('http://localhost/api/leads', {
      method: 'GET',
      headers: {
        'content-type': 'application/json',
        cookie: `${SESSION_COOKIE_NAME}=${token}`,
      },
    });
    const res = await proxy(req);
    expect(res.status).not.toBe(401);
  });

  it('webhook Asaas permanece publico (middleware nao bloqueia endpoint externo)', async () => {
    const req = new NextRequest('http://localhost/api/webhooks/asaas', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'evt_1', event: 'PAYMENT_CONFIRMED' }),
    });
    const res = await proxy(req);
    expect(res.status).not.toBe(401);
  });

  it('checkout permanece publico (cliente sem sessao pode acessar)', async () => {
    const req = new NextRequest('http://localhost/checkout', { method: 'GET' });
    const res = await proxy(req);
    expect(res.status).not.toBe(401);
  });


  it('domínio legado do Hub redireciona para o canônico antes da autenticação e preserva o checkout', async () => {
    const req = new NextRequest(
      'https://hub.alllogiconline.com.br/checkout?modulo=hospedagem&plano=profissional&ciclo=monthly',
      { method: 'GET' }
    );
    const res = await proxy(req);
    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe(
      'https://hub.agillex.com.br/checkout?modulo=hospedagem&plano=profissional&ciclo=monthly'
    );
  });

  it('webhook no domínio legado não recebe redirect HTTP', async () => {
    const req = new NextRequest('https://hub.alllogiconline.com.br/api/webhooks/asaas', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'evt_legacy', event: 'PAYMENT_CONFIRMED' }),
    });
    const res = await proxy(req);
    expect(res.status).not.toBe(308);
  });


  it('GET /api/agent-config sem sessao e sem x-api-key e bloqueado pelo middleware', async () => {
    const req = new NextRequest('http://localhost/api/agent-config?orgId=org-a', {
      method: 'GET',
    });
    const res = await proxy(req);
    expect(res.status).toBe(401);
  });

  it('GET /api/agent-config com x-api-key passa pelo middleware mesmo sem API_SECRET_KEY global (validacao na rota via n8n_api_credentials)', async () => {
    const saved = process.env.API_SECRET_KEY;
    delete process.env.API_SECRET_KEY;
    try {
      const req = new NextRequest('http://localhost/api/agent-config?orgId=org-a', {
        method: 'GET',
        headers: { 'x-api-key': 'chave-granular-n8n' },
      });
      const res = await proxy(req);
      expect(res.status).not.toBe(401);
    } finally {
      if (saved === undefined) delete process.env.API_SECRET_KEY;
      else process.env.API_SECRET_KEY = saved;
    }
  });
});
