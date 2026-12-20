import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import http from 'http';
import { readFileSync } from 'fs';

const COMPOSE_HOMOL = '/home/dresler/AllLogic/Projetos/familia-agillex/agillex-hub/docker-compose.homologacao.yml';
const ABS_NOTIF = '@/lib/notifications.ts';
const ABS_COBRANCA = '@/lib/cobranca.ts';

function startMockEvolutionServer(
  handler: (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void
): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => handler(req, body, res));
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function closeServer(server: http.Server | null): Promise<void> {
  if (!server) return Promise.resolve();
  return new Promise((resolve) => server.close(() => resolve()));
}

const savedEnv: Record<string, string | undefined> = {};

describe('Evolution API — configuração de homologação, contrato de envio e tratamento de falhas', () => {
  let mockServer: http.Server | null = null;

  beforeEach(() => {
    vi.resetModules();
    for (const key of ['EVOLUTION_API_KEY', 'EVOLUTION_API_URL', 'NEXT_PUBLIC_EVOLUTION_API_URL', 'EVOLUTION_INSTANCE_NAME', 'OPERATIONAL_WHATSAPP', 'DATABASE_URL', 'ASAAS_OUTBOX_INTERVAL_SECONDS']) {
      savedEnv[key] = process.env[key];
    }
    process.env.EVOLUTION_API_KEY = 'homol-test-evo-key';
    process.env.EVOLUTION_INSTANCE_NAME = 'agillex-homologacao';
    delete process.env.OPERATIONAL_WHATSAPP;
  });

  afterEach(async () => {
    vi.useRealTimers();
    await closeServer(mockServer);
    mockServer = null;
    vi.resetModules();
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  });

  it('docker-compose.homologacao.yml configura Traefik HTTPS, rede proxy e SERVER_URL de homologação sem segredos literais', () => {
    const content = readFileSync(COMPOSE_HOMOL, 'utf-8');
    expect(content).toContain('traefik.enable=true');
    expect(content).toContain('traefik.docker.network=proxy');
    expect(content).toContain('Host(`evolution-homologacao.alllogiconline.com.br`)');
    expect(content).toContain('entrypoints=websecure');
    expect(content).toContain('tls.certresolver=letsencrypt');
    expect(content).toContain('loadbalancer.server.port=8080');
    expect(content).toContain('SERVER_URL=${EVOLUTION_API_URL:-https://evolution-homologacao.alllogiconline.com.br}');
    expect(content).toContain('proxy:');
    expect(content).toContain('external: true');
    expect(content).toContain('wget -q -O /dev/null http://localhost:8080/');
    expect(content).not.toMatch(/postgresql:\/\//);
    expect(content).not.toMatch(/MatrizSuperSecret/);
  });

  it('envia payload no contrato esperado da Evolution API e retorna true sem destinatário real', async () => {
    const receivedRequests: Array<{ method?: string; url?: string; apikey?: string; body: any }> = [];
    const srv = await startMockEvolutionServer((req, body, res) => {
      receivedRequests.push({
        method: req.method,
        url: req.url,
        apikey: String(req.headers['apikey'] || ''),
        body: body ? JSON.parse(body) : null,
      });
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ key: { id: 'msg-sim-001' }, status: 'PENDING' }));
    });
    mockServer = srv.server;
    process.env.EVOLUTION_API_URL = srv.baseUrl;

    const { NotificationService } = await import(ABS_NOTIF);
    const svc = new NotificationService();
    const ok = await svc.sendWhatsAppText('(11) 90000-0000', 'Teste homologacao');

    expect(ok).toBe(true);
    expect(receivedRequests).toHaveLength(1);
    expect(receivedRequests[0].method).toBe('POST');
    expect(receivedRequests[0].url).toBe('/message/sendText/agillex-homologacao');
    expect(receivedRequests[0].apikey).toBe('homol-test-evo-key');
    expect(receivedRequests[0].body).toMatchObject({
      number: '5511900000000',
      text: 'Teste homologacao',
      options: { delay: 1200, presence: 'composing', linkPreview: false },
    });
  });

  it('retorna false quando Evolution API responde 401 Unauthorized', async () => {
    const srv = await startMockEvolutionServer((_req, _body, res) => {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 401, error: 'Unauthorized' }));
    });
    mockServer = srv.server;
    process.env.EVOLUTION_API_URL = srv.baseUrl;

    const { NotificationService } = await import(ABS_NOTIF);
    const svc = new NotificationService();
    const ok = await svc.sendWhatsAppText('5511900000000', 'Teste 401');
    expect(ok).toBe(false);
  });

  it('retorna false quando instância homologada está desconectada (erro 500 Evolution v2.3.7)', async () => {
    const srv = await startMockEvolutionServer((_req, _body, res) => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 500,
          error: 'Internal Server Error',
          response: { message: "Cannot read properties of undefined (reading 'onWhatsApp')" },
        })
      );
    });
    mockServer = srv.server;
    process.env.EVOLUTION_API_URL = srv.baseUrl;

    const { NotificationService } = await import(ABS_NOTIF);
    const svc = new NotificationService();
    const ok = await svc.sendWhatsAppText('5511900000000', 'Teste desconectado');
    expect(ok).toBe(false);
  });

  it('retorna false de forma segura quando ocorre timeout/abort na chamada Evolution', async () => {
    process.env.EVOLUTION_API_URL = 'http://127.0.0.1:59999';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new DOMException('Timeout', 'TimeoutError'));

    const { NotificationService } = await import(ABS_NOTIF);
    const svc = new NotificationService();
    const ok = await svc.sendWhatsAppText('5511900000000', 'Teste timeout');

    expect(ok).toBe(false);
    fetchSpy.mockRestore();
  });

  it('descobre primeira instância via /instance/fetchInstances quando EVOLUTION_INSTANCE_NAME não está definida', async () => {
    delete process.env.EVOLUTION_INSTANCE_NAME;
    const calls: string[] = [];
    const srv = await startMockEvolutionServer((req, _body, res) => {
      calls.push(`${req.method} ${req.url}`);
      if (req.url === '/instance/fetchInstances') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([{ name: 'agillex-homologacao', connectionStatus: 'open' }]));
        return;
      }
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'PENDING' }));
    });
    mockServer = srv.server;
    process.env.EVOLUTION_API_URL = srv.baseUrl;

    const { NotificationService } = await import(ABS_NOTIF);
    const svc = new NotificationService();
    const ok = await svc.sendWhatsAppText('5511900000000', 'Teste discovery');

    expect(ok).toBe(true);
    expect(calls).toEqual([
      'GET /instance/fetchInstances',
      'POST /message/sendText/agillex-homologacao',
    ]);
  });

  it('rejeita EVOLUTION_API_KEY placeholder no envio e normaliza barra final de EVOLUTION_API_URL', async () => {
    process.env.EVOLUTION_API_KEY = 'test-only-not-a-real-evolution-api-key-homologacao';
    process.env.EVOLUTION_API_URL = 'https://evolution-homologacao.alllogiconline.com.br';
    const { NotificationService: SvcPlaceholder } = await import(ABS_NOTIF);
    const svcPlaceholder = new SvcPlaceholder();
    expect(await svcPlaceholder.sendWhatsAppText('5511900000000', 'Bloqueado')).toBe(false);

    vi.resetModules();
    process.env.EVOLUTION_API_KEY = 'homol-test-evo-key';
    const receivedUrls: string[] = [];
    const srv = await startMockEvolutionServer((req, _body, res) => {
      receivedUrls.push(req.url || '');
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'PENDING' }));
    });
    mockServer = srv.server;
    process.env.EVOLUTION_API_URL = `${srv.baseUrl}/`;

    const { NotificationService } = await import(ABS_NOTIF);
    const svc = new NotificationService();
    const ok = await svc.sendWhatsAppText('5511900000000', 'Sem barra dupla');
    expect(ok).toBe(true);
    expect(receivedUrls).toEqual(['/message/sendText/agillex-homologacao']);
  });

  it('AgillexCobrancaService + asaas-outbox-worker propagam falha da Evolution API para retry via markOutboxFailure', async () => {
    const srv = await startMockEvolutionServer((_req, _body, res) => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 500, error: 'Instance disconnected' }));
    });
    mockServer = srv.server;
    process.env.EVOLUTION_API_URL = srv.baseUrl;
    process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:5432/test';
    process.env.ASAAS_OUTBOX_INTERVAL_SECONDS = '1';

    const markOutboxFailure = vi.fn().mockResolvedValue('retry');
    const markOutboxDone = vi.fn();
    const claimPendingOutboxRows = vi
      .fn()
      .mockResolvedValueOnce([
        {
          id: 'outbox-evo-fail-1',
          asaas_event_id: 'evt-evo-fail-1',
          effect_type: 'whatsapp_notification',
          idempotency_key: 'asaas:outbox:evt-evo-fail-1:whatsapp:confirmado',
          payload: {
            customerName: 'Teste Homologacao',
            customerPhone: '5511900000000',
            paymentId: 'pay-homol-1',
            value: 99.9,
            description: 'Plano Teste',
            stage: 'confirmado',
          },
          status: 'processing',
          attempts: 1,
          max_attempts: 5,
        },
      ])
      .mockResolvedValue([]);

    vi.doMock('@/lib/asaas-outbox.ts', () => ({
      claimPendingOutboxRows,
      markOutboxDone,
      markOutboxFailure,
    }));

    const { AgillexCobrancaService } = await import(ABS_COBRANCA);
    const cobranca = new AgillexCobrancaService();
    const directRes = await cobranca.processNotification({
      customerName: 'Teste Homologacao',
      customerPhone: '5511900000000',
      paymentId: 'pay-homol-1',
      value: 99.9,
      description: 'Plano Teste',
      stage: 'confirmado',
    });
    expect(directRes.success).toBe(false);

    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const worker = await import('@/lib/workers/asaas-outbox-worker');
    worker.startAsaasOutboxScheduler();
    vi.advanceTimersByTime(1000);
    for (let i = 0; i < 15 && markOutboxFailure.mock.calls.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    vi.useRealTimers();
    await worker.stopAsaasOutboxScheduler();

    expect(markOutboxDone).not.toHaveBeenCalled();
    expect(markOutboxFailure).toHaveBeenCalledTimes(1);
    const [failedId, failedError] = markOutboxFailure.mock.calls[0];
    expect(failedId).toBe('outbox-evo-fail-1');
    expect(failedError).toBeInstanceOf(Error);
    expect(String((failedError as Error).message)).toMatch(/Falha ao entregar notificação/);
    vi.doUnmock('@/lib/asaas-outbox.ts');
  });
});
