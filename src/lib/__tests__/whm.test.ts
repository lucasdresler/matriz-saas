import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import type { IncomingMessage } from 'http';
import https from 'https';
import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { WhmService } from '@/lib/whm';

let certDir: string;
let tlsOptions: { key: Buffer; cert: Buffer };
let activeServer: https.Server | null = null;
const savedEnv: Record<string, string | undefined> = {};

function startMockWhmHttps(
  handler: (req: IncomingMessage, res: any) => void
): Promise<{ server: https.Server; port: number }> {
  return new Promise((resolve) => {
    const server = https.createServer(tlsOptions, handler as any);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, port: addr.port });
    });
  });
}

function closeHttps(server: https.Server | null): Promise<void> {
  if (!server) return Promise.resolve();
  return new Promise((resolve) => server.close(() => resolve()));
}

beforeAll(() => {
  certDir = mkdtempSync(join(tmpdir(), 'whm-tls-test-'));
  const keyPath = join(certDir, 'key.pem');
  const certPath = join(certDir, 'cert.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048',
    '-keyout', keyPath,
    '-out', certPath,
    '-days', '1',
    '-nodes',
    '-subj', '/CN=127.0.0.1',
  ]);
  tlsOptions = {
    key: readFileSync(keyPath),
    cert: readFileSync(certPath),
  };
});

afterAll(() => {
  if (certDir) {
    rmSync(certDir, { recursive: true, force: true });
  }
});

beforeEach(() => {
  for (const key of ['WHM_HOST', 'WHM_PORT', 'WHM_USER', 'WHM_API_TOKEN']) {
    savedEnv[key] = process.env[key];
  }
  process.env.WHM_HOST = '127.0.0.1';
  process.env.WHM_PORT = '2087';
  process.env.WHM_USER = 'homoluser';
  process.env.WHM_API_TOKEN = 'homol-whm-secret-token-test';
});

afterEach(async () => {
  await closeHttps(activeServer);
  activeServer = null;
  for (const [key, val] of Object.entries(savedEnv)) {
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }
});

describe('WhmService — credenciais, consulta prévia, idempotência e falhas HTTPS', () => {
  it('rejeita placeholders de host, usuário e token em hasCredentials e createAccount', async () => {
    const svc = new WhmService();

    process.env.WHM_HOST = 'seu-servidor-whm.com';
    expect(svc.hasCredentials()).toBe(false);
    await expect(
      svc.createAccount({ domain: 'exemplo.com.br', contactemail: 'a@exemplo.com.br', planId: 'profissional' })
    ).rejects.toThrow(/Credenciais ou host WHM inválidos/);

    process.env.WHM_HOST = '127.0.0.1';
    process.env.WHM_USER = 'usuario-whm';
    expect(svc.hasCredentials()).toBe(false);

    process.env.WHM_USER = 'homoluser';
    process.env.WHM_API_TOKEN = 'seu-token-teste-nao-real-homologacao';
    expect(svc.hasCredentials()).toBe(false);
  });

  it('provisiona nova conta via listaccts + createacct enviando header WHM correto e mapeando plano top_avancado', async () => {
    const calls: Array<{ url: string; auth: string }> = [];
    const srv = await startMockWhmHttps((req, res) => {
      calls.push({
        url: req.url || '',
        auth: String(req.headers['authorization'] || ''),
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if ((req.url || '').startsWith('/json-api/listaccts')) {
        res.end(JSON.stringify({ metadata: { result: 1 }, data: { acct: [] } }));
        return;
      }
      if ((req.url || '').startsWith('/json-api/createacct')) {
        res.end(JSON.stringify({ metadata: { result: 1, reason: 'Account Creation Ok' } }));
        return;
      }
      res.end(JSON.stringify({ metadata: { result: 0, reason: 'Unknown' } }));
    });
    activeServer = srv.server;
    process.env.WHM_PORT = String(srv.port);

    const svc = new WhmService();
    const res = await svc.createAccount({
      domain: 'https://www.ClienteTeste.com.br/',
      contactemail: 'contato@clienteteste.com.br',
      planId: 'hospedagem_avancado',
      customerName: 'Cliente Teste',
    });

    expect(res.success).toBe(true);
    expect(res.alreadyExists).toBe(false);
    expect(res.domain).toBe('clienteteste.com.br');
    expect(res.package).toBe('top_avancado');
    expect(res.username.length).toBeLessThanOrEqual(14);
    expect(res.password.length).toBeGreaterThanOrEqual(16);
    expect(calls).toHaveLength(2);
    expect(calls[0].auth).toBe('whm homoluser:homol-whm-secret-token-test');
    expect(calls[0].url).toContain('/json-api/listaccts');
    expect(calls[0].url).toContain('search=clienteteste.com.br');
    expect(calls[1].url).toContain('/json-api/createacct');
    expect(calls[1].url).toContain('plan=top_avancado');
  });

  it('garante idempotência: quando o domínio já existe no WHM, não chama createacct e preserva username existente', async () => {
    const calls: string[] = [];
    const srv = await startMockWhmHttps((req, res) => {
      calls.push(req.url || '');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if ((req.url || '').startsWith('/json-api/listaccts')) {
        res.end(
          JSON.stringify({
            metadata: { result: 1 },
            data: {
              acct: [
                {
                  user: 'exemp1234',
                  domain: 'exemplo.com.br',
                  email: 'contato@exemplo.com.br',
                  plan: 'top_profissional',
                  suspended: 0,
                  ip: '177.104.163.165',
                },
              ],
            },
          })
        );
        return;
      }
      res.end(JSON.stringify({ metadata: { result: 0, reason: 'Should not call createacct' } }));
    });
    activeServer = srv.server;
    process.env.WHM_PORT = String(srv.port);

    const svc = new WhmService();
    const res = await svc.createAccount({
      domain: 'exemplo.com.br',
      contactemail: 'contato@exemplo.com.br',
      planId: 'profissional',
    });

    expect(res.success).toBe(true);
    expect(res.alreadyExists).toBe(true);
    expect(res.username).toBe('exemp1234');
    expect(res.password).toBe('');
    expect(res.serverIp).toBe('177.104.163.165');
    expect(res.package).toBe('top_profissional');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('/json-api/listaccts');
  });

  it('recupera de condição de corrida quando createacct informa domínio já existente', async () => {
    let listCalls = 0;
    const srv = await startMockWhmHttps((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if ((req.url || '').startsWith('/json-api/listaccts')) {
        listCalls += 1;
        res.end(
          JSON.stringify({
            metadata: { result: 1 },
            data: {
              acct: listCalls === 1
                ? []
                : [{ user: 'racedom99', domain: 'racedomain.com.br', email: 'a@b.com', plan: 'top_essencial', suspended: 0 }],
            },
          })
        );
        return;
      }
      res.end(
        JSON.stringify({
          metadata: { result: 0, reason: 'Sorry, a DNS entry for racedomain.com.br already exists' },
        })
      );
    });
    activeServer = srv.server;
    process.env.WHM_PORT = String(srv.port);

    const svc = new WhmService();
    const res = await svc.createAccount({
      domain: 'racedomain.com.br',
      contactemail: 'a@b.com',
      planId: 'essencial',
    });

    expect(res.success).toBe(true);
    expect(res.alreadyExists).toBe(true);
    expect(res.username).toBe('racedom99');
    expect(listCalls).toBe(2);
  });

  it('propaga falha de autenticação HTTP 401 e HTML inválido sem expor WHM_API_TOKEN', async () => {
    const srv = await startMockWhmHttps((_req, res) => {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ metadata: { result: 0, reason: 'Access denied' } }));
    });
    activeServer = srv.server;
    process.env.WHM_PORT = String(srv.port);

    const svc = new WhmService();
    let caught: Error | null = null;
    try {
      await svc.createAccount({
        domain: 'falha.com.br',
        contactemail: 'a@falha.com.br',
        planId: 'essencial',
      });
    } catch (e: any) {
      caught = e;
    }

    expect(caught).not.toBeNull();
    expect(caught?.message).toMatch(/Erro HTTP 401 do WHM: Access denied/);
    expect(caught?.message).not.toContain('homol-whm-secret-token-test');
  });

  it('trata resposta não-JSON (ex.: 502 Bad Gateway HTML) de forma explícita', async () => {
    const srv = await startMockWhmHttps((_req, res) => {
      res.writeHead(502, { 'Content-Type': 'text/html' });
      res.end('<html><body>502 Bad Gateway</body></html>');
    });
    activeServer = srv.server;
    process.env.WHM_PORT = String(srv.port);

    const svc = new WhmService();
    await expect(svc.listAccounts()).rejects.toThrow(/Resposta inválida do WHM \(status 502\)/);
  });

  it('interrompe requisição em timeout e lança erro claro', async () => {
    const srv = await startMockWhmHttps((_req, _res) => {
      // Simula servidor WHM que não responde dentro da janela
    });
    activeServer = srv.server;
    process.env.WHM_PORT = String(srv.port);

    const svc = new WhmService({ timeoutMs: 80 });
    await expect(svc.listAccounts()).rejects.toThrow(/Timeout ao aguardar resposta do servidor WHM/);
  });

  it('rejeita domínios inválidos, diferencia subdomínios em getAccountByDomain e trata JSON inesperado/403 sem expor métodos destrutivos', async () => {
    const srv = await startMockWhmHttps((req, res) => {
      const url = req.url || '';
      if (url.includes('search=nullpayload.com.br')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('null');
        return;
      }
      if (url.includes('search=forbidden.com.br')) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ cpanelresult: { error: 'Token revoked' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          metadata: { result: 1 },
          data: { acct: [{ user: 'sub123', domain: 'sub.exemplo.com.br', email: 'a@sub.exemplo.com.br', plan: 'top_essencial', suspended: 0 }] },
        })
      );
    });
    activeServer = srv.server;
    process.env.WHM_PORT = String(srv.port);

    const svc = new WhmService();
    await expect(svc.createAccount({ domain: 'invalido sem tld', contactemail: 'a@b.com', planId: 'essencial' })).rejects.toThrow(/domínio não informado/i);
    await expect(svc.getAccountByDomain('exemplo.com&extra=1')).rejects.toThrow(/Domínio inválido/);
    await expect(svc.getAccountByDomain('exemplo.com.br')).resolves.toBeNull();
    await expect(svc.getAccountByDomain('nullpayload.com.br')).rejects.toThrow(/payload JSON inválido/);
    await expect(svc.getAccountByDomain('forbidden.com.br')).rejects.toThrow(/Erro HTTP 403 do WHM: Token revoked/);

    // Operacoes destrutivas ainda fora do escopo: suspendAccount e terminateAccount nao existem.
    // removeAccount existe e e autorizado unicamente para a remocao controlada de alllogic.com.br (ETAPA-23).
    expect((svc as any).suspendAccount).toBeUndefined();
    expect((svc as any).terminateAccount).toBeUndefined();
    expect(typeof (svc as any).removeAccount).toBe('function');
  });

  it('exige certificado TLS válido quando WHM_HOST é um hostname (não aceita autoassinado)', async () => {
    const srv = await startMockWhmHttps((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ metadata: { result: 1 }, data: { acct: [] } }));
    });
    activeServer = srv.server;
    process.env.WHM_HOST = 'localhost';
    process.env.WHM_PORT = String(srv.port);

    const svc = new WhmService();
    await expect(svc.listAccounts()).rejects.toThrow(/Falha de rede ao conectar no WHM/);
  });
});
