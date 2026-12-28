import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
import http from 'node:http';

/* ========================================================================
 * Mocks de servicos externos (aliases @/ resolvidos via vitest.config.mts)
 * ======================================================================== */

vi.mock('@/lib/asaas', () => ({
  asaasService: {
    createOrUpdateCustomer: vi.fn(),
    createSubscription: vi.fn(),
    createPayment: vi.fn(),
    getPixQrCode: vi.fn(),
    getPayment: vi.fn(),
    hasCredentials: vi.fn(() => true),
  },
}));

vi.mock('@/lib/whm', () => ({
  whmService: {
    createAccount: vi.fn(),
    listAccounts: vi.fn(),
    getAccountByDomain: vi.fn(),
    hasCredentials: vi.fn(() => true),
  },
}));

vi.mock('@/lib/db', () => ({
  query: vi.fn(),
  withTransaction: vi.fn(),
}));

vi.mock('@/lib/hosting-provisioning', () => ({
  hostingProvisioningService: {
    registerIntent: vi.fn(),
    markProvisioned: vi.fn(),
    markFailed: vi.fn(),
    getByDomain: vi.fn(),
    getBySubscription: vi.fn(),
    getByOrganizationAndDomain: vi.fn(),
    getPending: vi.fn(),
    getFailed: vi.fn(),
    resolveOrCreateCheckoutOrganization: vi.fn(),
  },
  categorizeProvisioningError: vi.fn((error: unknown) => {
    if (error instanceof Error) {
      const message = error.message.toLowerCase();
      if (
        message.includes('econnrefused') ||
        message.includes('eai_again') ||
        message.includes('timeout') ||
        message.includes('network')
      ) {
        return 'external_unavailable';
      }
      if (message.includes('already exists') || message.includes('já existe')) {
        return 'already_exists';
      }
      return 'external';
    }
    return 'unknown';
  }),
}));

vi.mock('@/lib/notifications', () => ({
  notificationService: {
    notifyNewHostingOrder: vi.fn().mockResolvedValue(undefined),
    notifyTrialWelcome: vi.fn().mockResolvedValue(true),
    notifyDirectPurchaseCredentials: vi.fn().mockResolvedValue(true),
    notifyNewInfraOrder: vi.fn().mockResolvedValue(undefined),
    notifyNewTrialLead: vi.fn().mockResolvedValue(undefined),
    notifyTrialModuleAdded: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('@/lib/auth', () => ({
  generateTemporaryPassword: vi.fn(() => 'TempPass123!'),
  hashPassword: vi.fn(() => '$hashed$'),
  verifyPassword: vi.fn(() => true),
  signSessionToken: vi.fn().mockResolvedValue('token'),
  verifySessionToken: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/lib/checkout-token', () => ({
  createCheckoutStatusToken: vi.fn(() => 'valid-status-token'),
  verifyCheckoutStatusToken: vi.fn(() => ({
    paymentId: 'pay_1',
    domain: 'exemplo.com.br',
    planId: 'hospedagem_essencial',
    email: 'cliente@teste.com.br',
    cycle: 'monthly',
    exp: Math.floor(Date.now() / 1000) + 86400,
  })),
}));

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn(() => ({ allowed: true, remaining: 29, retryAfterSeconds: 900 })),
  getClientIp: vi.fn(() => '127.0.0.1'),
  resetRateLimiterForTests: vi.fn(),
}));

/* ========================================================================
 * Importacoes apos os mocks
 * ======================================================================== */

import { asaasService } from '@/lib/asaas';
import { whmService } from '@/lib/whm';
import { withTransaction } from '@/lib/db';
import {
  hostingProvisioningService,
  categorizeProvisioningError,
} from '@/lib/hosting-provisioning';
import { notificationService } from '@/lib/notifications';
import { verifyCheckoutStatusToken } from '@/lib/checkout-token';
import { checkRateLimit } from '@/lib/rate-limit';
import { POST as checkoutPOST, OPTIONS as checkoutOPTIONS } from '@/app/api/checkout/route';
import { GET as checkoutStatusGET, OPTIONS as checkoutStatusOPTIONS } from '@/app/api/checkout/status/route';

const mockAsaas = asaasService as unknown as Record<string, ReturnType<typeof vi.fn>>;
const mockWhm = whmService as unknown as Record<string, ReturnType<typeof vi.fn>>;
const mockDbTx = withTransaction as ReturnType<typeof vi.fn>;
const mockHosting = hostingProvisioningService as unknown as Record<string, ReturnType<typeof vi.fn>>;
const mockCatError = categorizeProvisioningError as ReturnType<typeof vi.fn>;
const mockNotify = notificationService as unknown as Record<string, ReturnType<typeof vi.fn>>;
const mockRateLimit = checkRateLimit as ReturnType<typeof vi.fn>;
const mockVerifyToken = verifyCheckoutStatusToken as ReturnType<typeof vi.fn>;

// Helpers de chamada para mocks tipados como Mock<Procedure | Constructable>
const callGetByDomain = mockHosting.getByDomain as unknown as (domain: string) => Promise<unknown>;
const callRegisterIntent = mockHosting.registerIntent as unknown as (input: Record<string, unknown>) => Promise<unknown>;
const callMarkProvisioned = mockHosting.markProvisioned as unknown as (input: Record<string, unknown>) => Promise<unknown>;
const callCatError = mockCatError as unknown as (error: unknown) => unknown;

let server: http.Server | null = null;
let baseUrl: string;

async function startServer(): Promise<void> {
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '', 'http://localhost');
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks);

    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.headers ?? {})) {
      if (value !== undefined) {
        headers[key] = Array.isArray(value) ? value.join(',') : String(value);
      }
    }

    const webReq = new Request(`http://localhost${url.pathname}${url.search}`, {
      method: req.method || 'GET',
      headers,
      body: body.length ? body : undefined,
    });

    let webRes: Response;
    if (url.pathname === '/api/checkout' && req.method === 'POST') {
      webRes = await checkoutPOST(webReq);
    } else if (url.pathname === '/api/checkout' && req.method === 'OPTIONS') {
      webRes = await checkoutOPTIONS(webReq);
    } else if (url.pathname === '/api/checkout/status' && req.method === 'GET') {
      webRes = await checkoutStatusGET(webReq);
    } else if (url.pathname === '/api/checkout/status' && req.method === 'OPTIONS') {
      webRes = await checkoutStatusOPTIONS(webReq);
    } else {
      webRes = new Response('Not Found', { status: 404 });
    }

    res.writeHead(webRes.status, Object.fromEntries(webRes.headers.entries()));
    const buf = await webRes.arrayBuffer();
    res.end(Buffer.from(buf));
  });

  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
}

async function stopServer(): Promise<void> {
  if (!server) return;
  await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = null;
}

async function fetchJson<T = Record<string, unknown>>(
  path: string,
  init: RequestInit = {}
): Promise<{ status: number; body: T; headers: Headers }> {
  const res = await fetch(`${baseUrl}${path}`, init);
  const contentType = res.headers.get('content-type') || '';
  const body = contentType.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, body, headers: res.headers };
}

function resetMocks(): void {
  vi.resetAllMocks();
  mockRateLimit.mockReturnValue({ allowed: true, remaining: 29, retryAfterSeconds: 900 });
  mockCatError.mockImplementation((error: unknown) => {
    if (error instanceof Error) {
      const message = error.message.toLowerCase();
      if (
        message.includes('econnrefused') ||
        message.includes('eai_again') ||
        message.includes('timeout') ||
        message.includes('network')
      ) {
        return 'external_unavailable';
      }
      if (message.includes('already exists') || message.includes('já existe')) {
        return 'already_exists';
      }
      return 'external';
    }
    return 'unknown';
  });
}

const PLAN_ID = 'hospedagem_essencial';
const DOMAIN = 'exemplo.com.br';
const EMAIL = 'cliente@teste.com.br';
const NAME = 'Cliente Teste';
const PHONE = '11999999999';
const CPF = '52998224725';

const baseCheckoutBody = {
  name: NAME,
  email: EMAIL,
  phone: PHONE,
  cpfCnpj: CPF,
  planId: PLAN_ID,
  cycle: 'monthly',
  domain: DOMAIN,
};

beforeAll(async () => {
  await startServer();
});

afterAll(async () => {
  await stopServer();
});

beforeEach(() => {
  resetMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/* ========================================================================
 * CHECKOUT — CARTAO DE CREDITO
 * ======================================================================== */

describe('Checkout HTTP — Cartão de Crédito', () => {
  it('checkout aprovado com provisionamento ativo (200, status active)', async () => {
    mockAsaas.createOrUpdateCustomer.mockResolvedValue({ id: 'cus_1' });
    mockAsaas.createSubscription.mockResolvedValue({ id: 'sub_1' });
    mockHosting.resolveOrCreateCheckoutOrganization.mockResolvedValue({
      id: 'org_1',
      name: 'Cliente Teste',
      slug: 'cliente-teste',
    });
    mockHosting.registerIntent.mockResolvedValue({
      id: 'host_1',
      status: 'pending',
      domain: DOMAIN,
      organization_id: 'org_1',
      asaas_subscription_id: 'sub_1',
      username: null,
      package: null,
      server_ip: null,
      cpanel_url: null,
      last_error: null,
      created_at: new Date(),
      updated_at: new Date(),
    });
    mockWhm.createAccount.mockResolvedValue({
      success: true,
      alreadyExists: false,
      domain: DOMAIN,
      username: 'user1',
      password: 'senha-secreta',
      cpanelUrl: 'https://whm:2083',
      serverIp: '1.2.3.4',
      nameservers: [],
      package: 'top_essencial',
      message: 'Conta cPanel provisionada com sucesso no servidor!',
    });
    mockHosting.markProvisioned.mockResolvedValue({
      id: 'host_1',
      status: 'active',
      domain: DOMAIN,
      username: 'user1',
      package: 'top_essencial',
      server_ip: '1.2.3.4',
      cpanel_url: 'https://whm:2083',
    });

    const { status, body } = await fetchJson('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...baseCheckoutBody,
        billingMethod: 'CREDIT_CARD',
        creditCard: {
          number: '4111111111111111',
          holderName: 'Cliente Teste',
          expiryMonth: '12',
          expiryYear: '2030',
          ccv: '123',
        },
      }),
    });

    expect(status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      status: 'active',
      billingMethod: 'CREDIT_CARD',
      subscriptionId: 'sub_1',
      plan: 'Hospedagem Essencial',
      domain: DOMAIN,
      provisioningStatus: 'active',
    });
    expect(mockWhm.createAccount).toHaveBeenCalledTimes(1);
    expect(mockHosting.markProvisioned).toHaveBeenCalledTimes(1);
    expect(mockNotify.notifyNewHostingOrder).toHaveBeenCalledTimes(1);
  });

  it('WHM indisponível → provisioningStatus failed, assinatura preservada (200)', async () => {
    mockAsaas.createOrUpdateCustomer.mockResolvedValue({ id: 'cus_1' });
    mockAsaas.createSubscription.mockResolvedValue({ id: 'sub_1' });
    mockHosting.resolveOrCreateCheckoutOrganization.mockResolvedValue({
      id: 'org_1',
      name: 'Cliente Teste',
      slug: 'cliente-teste',
    });
    mockHosting.registerIntent.mockResolvedValue({
      id: 'host_1',
      status: 'pending',
      domain: DOMAIN,
      organization_id: 'org_1',
      asaas_subscription_id: 'sub_1',
      username: null,
      package: null,
      server_ip: null,
      cpanel_url: null,
      last_error: null,
      created_at: new Date(),
      updated_at: new Date(),
    });
    mockWhm.createAccount.mockRejectedValue(new Error('ECONNREFUSED: WHM indisponível'));
    mockHosting.markFailed.mockResolvedValue({
      id: 'host_1',
      status: 'failed',
      domain: DOMAIN,
      last_error: 'external_unavailable',
    });
    mockCatError.mockReturnValue('external_unavailable');

    const { status, body } = await fetchJson('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...baseCheckoutBody,
        billingMethod: 'CREDIT_CARD',
        creditCard: {
          number: '4111111111111111',
          holderName: 'Cliente Teste',
          expiryMonth: '12',
          expiryYear: '2030',
          ccv: '123',
        },
      }),
    });

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.provisioningStatus).toBe('failed');
    expect(body.status).toBe('pending');
    expect(mockHosting.markFailed).toHaveBeenCalledTimes(1);
  });

  it('WHM criado, mas persistência falha (markProvisioned null) → recuperável (200)', async () => {
    mockAsaas.createOrUpdateCustomer.mockResolvedValue({ id: 'cus_1' });
    mockAsaas.createSubscription.mockResolvedValue({ id: 'sub_1' });
    mockHosting.resolveOrCreateCheckoutOrganization.mockResolvedValue({
      id: 'org_1',
      name: 'Cliente Teste',
      slug: 'cliente-teste',
    });
    mockHosting.registerIntent.mockResolvedValue({
      id: 'host_1',
      status: 'pending',
      domain: DOMAIN,
      organization_id: 'org_1',
      asaas_subscription_id: 'sub_1',
      username: null,
      package: null,
      server_ip: null,
      cpanel_url: null,
      last_error: null,
      created_at: new Date(),
      updated_at: new Date(),
    });
    mockWhm.createAccount.mockResolvedValue({
      success: true,
      alreadyExists: false,
      domain: DOMAIN,
      username: 'user1',
      password: 'senha-secreta',
      cpanelUrl: 'https://whm:2083',
      serverIp: '1.2.3.4',
      nameservers: [],
      package: 'top_essencial',
      message: 'Conta cPanel provisionada com sucesso no servidor!',
    });
    // markProvisioned retorna null: WHM criou, banco não persistiu
    mockHosting.markProvisioned.mockResolvedValue(null);
    mockHosting.markFailed.mockResolvedValue({
      id: 'host_1',
      status: 'failed',
      domain: DOMAIN,
      last_error: 'external',
    });

    const { status, body } = await fetchJson('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...baseCheckoutBody,
        billingMethod: 'CREDIT_CARD',
        creditCard: {
          number: '4111111111111111',
          holderName: 'Cliente Teste',
          expiryMonth: '12',
          expiryYear: '2030',
          ccv: '123',
        },
      }),
    });

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.provisioningStatus).toBe('failed');
    expect(mockHosting.markFailed).toHaveBeenCalledTimes(1);
  });

  it('falha na persistência PostgreSQL (markProvisioned lança erro) → recuperável (200)', async () => {
    mockAsaas.createOrUpdateCustomer.mockResolvedValue({ id: 'cus_1' });
    mockAsaas.createSubscription.mockResolvedValue({ id: 'sub_1' });
    mockHosting.resolveOrCreateCheckoutOrganization.mockResolvedValue({
      id: 'org_1',
      name: 'Cliente Teste',
      slug: 'cliente-teste',
    });
    mockHosting.registerIntent.mockResolvedValue({
      id: 'host_1',
      status: 'pending',
      domain: DOMAIN,
      organization_id: 'org_1',
      asaas_subscription_id: 'sub_1',
      username: null,
      package: null,
      server_ip: null,
      cpanel_url: null,
      last_error: null,
      created_at: new Date(),
      updated_at: new Date(),
    });
    mockWhm.createAccount.mockResolvedValue({
      success: true,
      alreadyExists: false,
      domain: DOMAIN,
      username: 'user1',
      password: 'senha-secreta',
      cpanelUrl: 'https://whm:2083',
      serverIp: '1.2.3.4',
      nameservers: [],
      package: 'top_essencial',
      message: 'Conta cPanel provisionada com sucesso no servidor!',
    });
    mockHosting.markProvisioned.mockRejectedValue(new Error('Falha de conexão PostgreSQL'));
    mockHosting.markFailed.mockResolvedValue({
      id: 'host_1',
      status: 'failed',
      domain: DOMAIN,
      last_error: 'external',
    });

    const { status, body } = await fetchJson('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...baseCheckoutBody,
        billingMethod: 'CREDIT_CARD',
        creditCard: {
          number: '4111111111111111',
          holderName: 'Cliente Teste',
          expiryMonth: '12',
          expiryYear: '2030',
          ccv: '123',
        },
      }),
    });

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.provisioningStatus).toBe('failed');
    expect(mockHosting.markFailed).toHaveBeenCalledTimes(1);
  });

  it('requisição duplicada de checkout → idempotência, WHM chamado uma vez (200)', async () => {
    mockAsaas.createOrUpdateCustomer.mockResolvedValue({ id: 'cus_1' });
    mockAsaas.createSubscription.mockResolvedValue({ id: 'sub_1' });
    mockHosting.resolveOrCreateCheckoutOrganization.mockResolvedValue({
      id: 'org_1',
      name: 'Cliente Teste',
      slug: 'cliente-teste',
    });
    // Primeira chamada: pending
    mockHosting.registerIntent.mockResolvedValueOnce({
      id: 'host_1',
      status: 'pending',
      domain: DOMAIN,
      organization_id: 'org_1',
      asaas_subscription_id: 'sub_1',
      username: null,
      package: null,
      server_ip: null,
      cpanel_url: null,
      last_error: null,
      created_at: new Date(),
      updated_at: new Date(),
    });
    // Segunda chamada: já active (idempotente)
    mockHosting.registerIntent.mockResolvedValueOnce({
      id: 'host_1',
      status: 'active',
      domain: DOMAIN,
      organization_id: 'org_1',
      asaas_subscription_id: 'sub_1',
      username: 'user1',
      package: 'top_essencial',
      server_ip: '1.2.3.4',
      cpanel_url: 'https://whm:2083',
      last_error: null,
      created_at: new Date(),
      updated_at: new Date(),
    });
    mockWhm.createAccount.mockResolvedValue({
      success: true,
      alreadyExists: false,
      domain: DOMAIN,
      username: 'user1',
      password: 'senha-secreta',
      cpanelUrl: 'https://whm:2083',
      serverIp: '1.2.3.4',
      nameservers: [],
      package: 'top_essencial',
      message: 'Conta cPanel provisionada com sucesso no servidor!',
    });
    mockHosting.markProvisioned.mockResolvedValue({
      id: 'host_1',
      status: 'active',
      domain: DOMAIN,
      username: 'user1',
      package: 'top_essencial',
    });

    const payload = {
      ...baseCheckoutBody,
      billingMethod: 'CREDIT_CARD',
      creditCard: {
        number: '4111111111111111',
        holderName: 'Cliente Teste',
        expiryMonth: '12',
        expiryYear: '2030',
        ccv: '123',
      },
    };

    const r1 = await fetchJson('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const r2 = await fetchJson('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    // WHM chamado apenas na primeira vez (segunda reusa registro ativo)
    expect(mockWhm.createAccount).toHaveBeenCalledTimes(1);
    expect(r1.body.provisioningStatus).toBe('active');
    expect(r2.body.provisioningStatus).toBe('active');
  });

  it('campos obrigatórios ausentes → 400', async () => {
    const { status, body } = await fetchJson('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(status).toBe(400);
    expect(body.error).toContain('obrigatorios');
  });

  it('plano inválido → 400', async () => {
    mockAsaas.createOrUpdateCustomer.mockResolvedValue({ id: 'cus_1' });
    const { status, body } = await fetchJson('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...baseCheckoutBody,
        planId: 'plano-inexistente',
        billingMethod: 'CREDIT_CARD',
        creditCard: {
          number: '4111111111111111',
          holderName: 'Cliente Teste',
          expiryMonth: '12',
          expiryYear: '2030',
          ccv: '123',
        },
      }),
    });
    expect(status).toBe(400);
    expect(body.error).toContain('Plano inválido');
  });

  it('plano hospedagem sem domínio → 400', async () => {
    mockAsaas.createOrUpdateCustomer.mockResolvedValue({ id: 'cus_1' });
    const { status, body } = await fetchJson('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...baseCheckoutBody,
        domain: '',
        billingMethod: 'CREDIT_CARD',
        creditCard: {
          number: '4111111111111111',
          holderName: 'Cliente Teste',
          expiryMonth: '12',
          expiryYear: '2030',
          ccv: '123',
        },
      }),
    });
    expect(status).toBe(400);
    expect(body.error).toContain('Domínio');
  });

  it('rate limit excedido → 429', async () => {
    mockRateLimit.mockReturnValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 900,
    });
    mockAsaas.createOrUpdateCustomer.mockResolvedValue({ id: 'cus_1' });
    const { status } = await fetchJson('/api/checkout', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': '1.2.3.4',
      },
      body: JSON.stringify({
        ...baseCheckoutBody,
        billingMethod: 'CREDIT_CARD',
        creditCard: {
          number: '4111111111111111',
          holderName: 'Cliente Teste',
          expiryMonth: '12',
          expiryYear: '2030',
          ccv: '123',
        },
      }),
    });
    expect(status).toBe(429);
  });

  it('origem CORS não permitida em OPTIONS → 403', async () => {
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://site-malicioso.com.br' },
    });
    expect(res.status).toBe(403);
  });

  it('origem CORS permitida em OPTIONS → 204 com cabeçalhos', async () => {
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://agillex.com.br' },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://agillex.com.br');
  });
});

/* ========================================================================
 * CHECKOUT — PIX
 * ======================================================================== */

describe('Checkout HTTP — PIX', () => {
  it('PIX gerado com status pending e QR Code (200)', async () => {
    mockAsaas.createOrUpdateCustomer.mockResolvedValue({ id: 'cus_1' });
    mockAsaas.createPayment.mockResolvedValue({
      id: 'pay_1',
      status: 'PENDING',
      value: 29.90,
      bankSlipUrl: undefined,
      invoiceUrl: undefined,
    });
    mockAsaas.getPixQrCode.mockResolvedValue({
      encodedImage: 'data:image/png;base64,iVBORw0...',
      payload: '0002012658...',
      expirationDate: '2026-12-15T10:00:00Z',
    });
    mockHosting.resolveOrCreateCheckoutOrganization.mockResolvedValue({
      id: 'org_1',
      name: 'Cliente Teste',
      slug: 'cliente-teste',
    });
    mockHosting.registerIntent.mockResolvedValue({
      id: 'host_1',
      status: 'pending',
      domain: DOMAIN,
      organization_id: 'org_1',
      asaas_subscription_id: 'pay_1',
      username: null,
      package: null,
      server_ip: null,
      cpanel_url: null,
      last_error: null,
      created_at: new Date(),
      updated_at: new Date(),
    });

    const { status, body } = await fetchJson<{ success: boolean; status: string; billingMethod: string; paymentId: string; qrCodeBase64: string; copyPaste: string; expirationDate: string }>('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...baseCheckoutBody,
        billingMethod: 'PIX',
      }),
    });

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.status).toBe('pending');
    expect(body.billingMethod).toBe('PIX');
    expect(body.paymentId).toBe('pay_1');
    expect(body.qrCodeBase64).toBeDefined();
    expect(body.copyPaste).toBeDefined();
    expect(body.expirationDate).toBeDefined();
    expect(mockAsaas.createPayment).toHaveBeenCalledTimes(1);
    expect(mockHosting.registerIntent).toHaveBeenCalledTimes(1);
    // PIX não chama o WHM diretamente
    expect(mockWhm.createAccount).not.toHaveBeenCalled();
  });

  it('PIX sem domínio de hospedagem (plano não-hospedagem) não registra intenção de provisionamento', async () => {
    mockDbTx.mockImplementation(async (work) => {
      const mockClient = {
        query: vi.fn()
          .mockResolvedValueOnce({ rows: [{ user_id: 'u_pro', org_id: 'org_pro' }], rowCount: 1 })
          .mockResolvedValueOnce({ rows: [], rowCount: 1 })
          .mockResolvedValueOnce({ rows: [], rowCount: 1 })
          .mockResolvedValueOnce({ rows: [{ id: 'intent_pro_1' }], rowCount: 1 }),
      };
      return work(mockClient);
    });
    mockAsaas.createOrUpdateCustomer.mockResolvedValue({ id: 'cus_1' });
    mockAsaas.createPayment.mockResolvedValue({
      id: 'pay_2',
      status: 'PENDING',
      value: 99.90,
    });
    mockAsaas.getPixQrCode.mockResolvedValue({
      encodedImage: 'data:image/png;base64,',
      payload: '000201',
      expirationDate: '2026-12-15T10:00:00Z',
    });

    const { status, body } = await fetchJson<{ status: string }>('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: NAME,
        email: EMAIL,
        phone: PHONE,
        cpfCnpj: CPF,
        planId: 'pro',
        cycle: 'monthly',
        domain: '',
        billingMethod: 'PIX',
      }),
    });

    expect(status).toBe(200);
    expect(body.status).toBe('pending');
    expect(mockHosting.registerIntent).not.toHaveBeenCalled();
    expect(mockWhm.createAccount).not.toHaveBeenCalled();
  });
});

/* ========================================================================
 * CHECKOUT STATUS (GET)
 * ======================================================================== */

describe('Checkout Status HTTP', () => {
  it('pagamento aprovado (RECEIVED) + provisionamento ativo → isPaid true, provisioning presente', async () => {
    mockAsaas.getPayment.mockResolvedValue({
      id: 'pay_1',
      status: 'RECEIVED',
      value: 29.90,
      clientPaymentDate: '2026-12-05T10:00:00Z',
      externalReference: `hosting:${PLAN_ID}:${DOMAIN}`,
    });
    mockHosting.getByDomain.mockResolvedValue({
      id: 'host_1',
      status: 'active',
      domain: DOMAIN,
      username: 'user1',
      package: 'top_essencial',
      server_ip: '1.2.3.4',
      cpanel_url: 'https://whm:2083',
      last_error: null,
      created_at: new Date(),
      updated_at: new Date(),
      organization_id: 'org_1',
      asaas_subscription_id: 'pay_1',
    });

    const { status, body } = await fetchJson<{ isPaid: boolean; status: string; provisioning: { success: boolean; username: string; domain: string } | null }>(
      `/api/checkout/status?paymentId=pay_1&domain=${DOMAIN}&planId=${PLAN_ID}&statusToken=valid-status-token`
    );

    expect(status).toBe(200);
    expect(body.isPaid).toBe(true);
    expect(body.status).toBe('RECEIVED');
    expect(body.provisioning).not.toBeNull();
    expect(body.provisioning?.success).toBe(true);
    expect(body.provisioning?.username).toBe('user1');
    expect(body.provisioning?.domain).toBe(DOMAIN);
    expect(mockAsaas.getPayment).toHaveBeenCalledWith('pay_1');
    expect(mockHosting.getByDomain).toHaveBeenCalledWith(DOMAIN);
  });

  it('pagamento pendente → isPaid false, provisioning null (200)', async () => {
    mockAsaas.getPayment.mockResolvedValue({
      id: 'pay_1',
      status: 'PENDING',
      value: 29.90,
      clientPaymentDate: null,
      externalReference: `hosting:${PLAN_ID}:${DOMAIN}`,
    });

    const { status, body } = await fetchJson<{ isPaid: boolean; status: string; provisioning: { success: boolean } | null }>(
      `/api/checkout/status?paymentId=pay_1&domain=${DOMAIN}&planId=${PLAN_ID}&statusToken=valid-status-token`
    );

    expect(status).toBe(200);
    expect(body.isPaid).toBe(false);
    expect(body.status).toBe('PENDING');
    expect(body.provisioning).toBeNull();
  });

  it('paymentId inválido → 400', async () => {
    const { status, body } = await fetchJson<{ error: string }>('/api/checkout/status?paymentId=abc');
    expect(status).toBe(400);
    expect(body.error).toContain('paymentId');
  });

  it('token de status inválido para hospedagem → 403', async () => {
    mockVerifyToken.mockReturnValue(null);

    mockAsaas.getPayment.mockResolvedValue({
      id: 'pay_1',
      status: 'PENDING',
      value: 29.90,
    });

    // Sem statusToken: wantsHostingProvision true mas token ausente/inválido
    const { status, body } = await fetchJson<{ error: string }>(
      `/api/checkout/status?paymentId=pay_1&domain=${DOMAIN}&planId=${PLAN_ID}`
    );
    expect(status).toBe(403);
    expect(body.error).toContain('Autorização inválida');
  });

  it('valor pago inferior ao esperado → 403', async () => {
    // verifyCheckoutStatusToken está mocado como válido
    mockAsaas.getPayment.mockResolvedValue({
      id: 'pay_1',
      status: 'RECEIVED',
      value: 10.00, // menor que 29.90
      externalReference: `hosting:${PLAN_ID}:${DOMAIN}`,
    });

    const { status, body } = await fetchJson<{ error: string }>(
      `/api/checkout/status?paymentId=pay_1&domain=${DOMAIN}&planId=${PLAN_ID}&statusToken=valid-status-token`
    );
    expect(status).toBe(403);
    expect(body.error).toContain('Valor pago inferior');
  });
});

/* ========================================================================
 * RECUPERAÇÃO DE PROVISIONAMENTO PENDENTE
 * ======================================================================== */

describe('Recuperação de provisionamento pendente', () => {
  it('registerIntent reabre registro falhado para retry pelo worker', async () => {
    const failedRow = {
      id: 'host_1',
      status: 'failed',
      domain: DOMAIN,
      organization_id: 'org_1',
      asaas_subscription_id: 'sub_1',
      username: null,
      package: null,
      server_ip: null,
      cpanel_url: null,
      last_error: 'external_unavailable',
      created_at: new Date(),
      updated_at: new Date(),
    };
    mockHosting.getByDomain.mockResolvedValue(failedRow);
    mockHosting.registerIntent.mockResolvedValue({
      ...failedRow,
      status: 'pending',
    });

    const existing = (await callGetByDomain(DOMAIN)) as { status?: string } | null;
    expect(existing?.status).toBe('failed');

    const reopened = (await callRegisterIntent({
      organizationId: 'org_1',
      asaasSubscriptionId: 'sub_novo',
      domain: DOMAIN,
    })) as { status: string };
    expect(reopened.status).toBe('pending');
    expect(mockHosting.registerIntent).toHaveBeenCalledTimes(1);
  });

  it('markProvisioned não sobrescreve registro já ativo (condição de corrida)', async () => {
    mockHosting.markProvisioned.mockResolvedValue(null); // WHERE status IN ('pending','failed') não casa

    const result = await callMarkProvisioned({
      hostingAccountId: 'host_1',
      domain: DOMAIN,
      username: 'user2',
      package: 'top_profissional',
      serverIp: '1.2.3.4',
      cpanelUrl: 'https://whm:2083',
    });
    expect(result).toBeNull();
  });

  it('categorizeProvisioningError reduz erros a categorias genéricas (sem credenciais)', async () => {
    expect(callCatError(new Error('ECONNREFUSED'))).toBe('external_unavailable');
    expect(callCatError(new Error('timeout'))).toBe('external_unavailable');
    expect(callCatError(new Error('already exists'))).toBe('already_exists');
    expect(callCatError({})).toBe('unknown');
  });
});

/* ========================================================================
 * TRIAL (isTrial) — fluxo de teste gratuito
 * ======================================================================== */

describe('Checkout HTTP — Trial (isTrial)', () => {
  it('trial aprovado (200, status trial)', async () => {
    // withTransaction mocado para simular banco sem conta existente
    mockDbTx.mockImplementation(async (work) => {
      const mockClient = {
        query: vi.fn(),
      };
      // Chamadas de SELECT retornam vazio (nao existe conta)
      // Chamadas de INSERT retornam a linha criada
      mockClient.query
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // existingCheck (organizations)
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // phoneConflict
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // userConflict
        .mockResolvedValueOnce({ rows: [{ id: 'user_1' }], rowCount: 1 }) // insert auth.users
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // existingSlug
        .mockResolvedValueOnce({ rows: [{ id: 'org_1', created_at: new Date() }], rowCount: 1 }) // insert organizations
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // insert organization_members
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // insert leads
      return work(mockClient);
    });

    mockNotify.notifyTrialWelcome.mockResolvedValue(true);

    const { status, body } = await fetchJson<{ success: boolean; status: string; plan?: string }>('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: NAME,
        email: EMAIL,
        phone: PHONE,
        cpfCnpj: CPF,
        companyName: 'Empresa Teste',
        planId: 'agenda_inicial',
        cycle: 'monthly',
        isTrial: true,
      }),
    });

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.status).toBe('trial');
    expect(body.plan).toBe('Agenda 1 Profissional');
    expect(mockDbTx).toHaveBeenCalledTimes(1);
    expect(mockNotify.notifyTrialWelcome).toHaveBeenCalledTimes(1);
  });

  it('rejeita isTrial=true no backend para hospedagem, vps e dominio (400)', async () => {
    for (const planId of ['hospedagem_profissional', 'vps-pro', 'dominio-com-br']) {
      const { status, body } = await fetchJson<{ error: string }>('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: NAME,
          email: EMAIL,
          phone: PHONE,
          cpfCnpj: CPF,
          planId,
          cycle: 'monthly',
          domain: DOMAIN,
          isTrial: true,
        }),
      });
      expect(status).toBe(400);
      expect(body.error).toMatch(/não possui período de teste/i);
    }
  });
});

describe('Checkout HTTP — Hospedagem (Boleto/Débito), VPS, Domínio e anti-fraude Cartão', () => {
  it('envia postalCode e addressNumber em creditCardHolderInfo no Cartão de Crédito', async () => {
    mockAsaas.createOrUpdateCustomer.mockResolvedValue({ id: 'cus_cc' });
    mockAsaas.createSubscription.mockResolvedValue({ id: 'sub_cc' });
    mockHosting.resolveOrCreateCheckoutOrganization.mockResolvedValue({ id: 'org_cc', name: NAME, slug: 'cli' });
    mockHosting.registerIntent.mockResolvedValue({
      id: 'host_cc',
      status: 'pending',
      domain: DOMAIN,
      organization_id: 'org_cc',
      asaas_subscription_id: 'sub_cc',
      username: null,
      package: null,
      server_ip: null,
      cpanel_url: null,
      last_error: null,
      created_at: new Date(),
      updated_at: new Date(),
    });
    mockWhm.createAccount.mockResolvedValue({
      success: true,
      domain: DOMAIN,
      username: 'usercc',
      password: 'p',
      cpanelUrl: 'https://whm:2083',
      serverIp: '1.2.3.4',
      nameservers: [],
      package: 'top_essencial',
      message: 'ok',
    });
    mockHosting.markProvisioned.mockResolvedValue({ id: 'host_cc', status: 'active' });

    const { status } = await fetchJson('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...baseCheckoutBody,
        postalCode: '01310-100',
        addressNumber: '1578',
        billingMethod: 'CREDIT_CARD',
        creditCard: {
          number: '4111111111111111',
          holderName: 'Cliente Teste',
          expiryMonth: '12',
          expiryYear: '2030',
          ccv: '123',
        },
      }),
    });

    expect(status).toBe(200);
    expect(mockAsaas.createSubscription).toHaveBeenCalledWith(
      expect.objectContaining({
        creditCardHolderInfo: expect.objectContaining({
          postalCode: '01310-100',
          addressNumber: '1578',
        }),
      })
    );
  });

  it('registra intenção de hospedagem no checkout por BOLETO e DEBIT_CARD', async () => {
    mockAsaas.createOrUpdateCustomer.mockResolvedValue({ id: 'cus_hb' });
    mockAsaas.createPayment.mockResolvedValue({
      id: 'pay_hb',
      status: 'PENDING',
      invoiceUrl: 'https://asaas.example/i/pay_hb',
      bankSlipUrl: 'https://asaas.example/b/pay_hb',
    });
    mockHosting.resolveOrCreateCheckoutOrganization.mockResolvedValue({ id: 'org_hb', name: NAME, slug: 'cli' });
    mockHosting.registerIntent.mockResolvedValue({ id: 'host_hb', status: 'pending' });

    for (const billingMethod of ['BOLETO', 'DEBIT_CARD']) {
      const { status, body } = await fetchJson<{ success: boolean; billingMethod: string }>('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...baseCheckoutBody,
          billingMethod,
        }),
      });
      expect(status).toBe(200);
      expect(body.success).toBe(true);
      expect(body.billingMethod).toBe(billingMethod);
    }

    expect(mockHosting.registerIntent).toHaveBeenCalledTimes(2);
  });

  it('contratação de Domínio (.com.br) exige domínio, usa valor anual (59.90) e não cria workspace SaaS', async () => {
    mockAsaas.createOrUpdateCustomer.mockResolvedValue({ id: 'cus_dom' });
    mockAsaas.createPayment.mockResolvedValue({
      id: 'pay_dom',
      status: 'PENDING',
      value: 59.9,
    });
    mockAsaas.getPixQrCode.mockResolvedValue({
      encodedImage: 'data:image/png;base64,',
      payload: '000201',
      expirationDate: '2026-12-30T10:00:00Z',
    });

    const missingDomain = await fetchJson<{ error: string }>('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: NAME,
        email: EMAIL,
        phone: PHONE,
        cpfCnpj: CPF,
        planId: 'dominio-com-br',
        cycle: 'monthly',
        billingMethod: 'PIX',
      }),
    });
    expect(missingDomain.status).toBe(400);

    const ok = await fetchJson<{ success: boolean; amount: number; domain?: string }>('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: NAME,
        email: EMAIL,
        phone: PHONE,
        cpfCnpj: CPF,
        planId: 'dominio-com-br',
        cycle: 'monthly',
        domain: 'minhaempresa.com.br',
        billingMethod: 'PIX',
      }),
    });

    expect(ok.status).toBe(200);
    expect(ok.body.amount).toBe(59.9);
    expect(ok.body.domain).toBe('minhaempresa.com.br');
    expect(mockDbTx).not.toHaveBeenCalled();
    expect(mockAsaas.createPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        value: 59.9,
        externalReference: 'domain:dominio-com-br:minhaempresa.com.br',
      })
    );
  });

  it('contratação de VPS por Cartão notifica infraestrutura sem criar workspace SaaS', async () => {
    mockAsaas.createOrUpdateCustomer.mockResolvedValue({ id: 'cus_vps' });
    mockAsaas.createSubscription.mockResolvedValue({ id: 'sub_vps' });

    const { status, body } = await fetchJson<{ success: boolean; message: string }>('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: NAME,
        email: EMAIL,
        phone: PHONE,
        cpfCnpj: CPF,
        planId: 'vps-pro',
        cycle: 'monthly',
        billingMethod: 'CREDIT_CARD',
        creditCard: {
          number: '4111111111111111',
          holderName: 'Cliente Teste',
          expiryMonth: '12',
          expiryYear: '2030',
          ccv: '123',
        },
      }),
    });

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.message).toMatch(/servidor VPS/i);
    expect(mockDbTx).not.toHaveBeenCalled();
    expect((mockNotify as any).notifyNewInfraOrder).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'vps', planName: 'VPS Pro' })
    );
  });

  it('permite CORS da AllLogic Online (https://alllogiconline.com.br) em /api/checkout e /api/checkout/status e bloqueia origem desconhecida', async () => {
    const allowedRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://alllogiconline.com.br' },
    });
    expect(allowedRes.status).toBe(204);
    expect(allowedRes.headers.get('access-control-allow-origin')).toBe('https://alllogiconline.com.br');

    const statusOptionsRes = await fetch(`${baseUrl}/api/checkout/status`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://alllogiconline.com.br' },
    });
    expect(statusOptionsRes.status).toBe(204);
    expect(statusOptionsRes.headers.get('access-control-allow-origin')).toBe('https://alllogiconline.com.br');

    mockAsaas.getPayment.mockResolvedValue({
      id: 'pay_cors',
      status: 'PENDING',
      value: 59.9,
    });
    const statusGetRes = await fetch(`${baseUrl}/api/checkout/status?paymentId=pay_cors`, {
      method: 'GET',
      headers: { Origin: 'https://alllogiconline.com.br' },
    });
    expect(statusGetRes.status).toBe(200);
    expect(statusGetRes.headers.get('access-control-allow-origin')).toBe('https://alllogiconline.com.br');

    const deniedRes = await fetch(`${baseUrl}/api/checkout/status`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(deniedRes.status).toBe(403);
  });
});
