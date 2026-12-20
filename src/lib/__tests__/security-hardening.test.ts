import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockDb = vi.hoisted(() => ({
  query: vi.fn(),
  withTransaction: vi.fn(async (work: (client: { query: typeof mockDb.query }) => Promise<unknown>) =>
    work({ query: mockDb.query })
  ),
}));

const mockAsaas = vi.hoisted(() => ({
  getPayment: vi.fn(),
  hasCredentials: vi.fn(() => true),
  createOrUpdateCustomer: vi.fn(),
  createSubscription: vi.fn(),
}));

const mockWhm = vi.hoisted(() => ({
  createAccount: vi.fn(),
  hasCredentials: vi.fn(() => true),
}));

const mockNotifications = vi.hoisted(() => ({
  notifyNewHostingOrder: vi.fn(),
}));

const mockScheduler = vi.hoisted(() => ({
  syncServiceWithScheduler: vi.fn(),
  deleteServiceFromScheduler: vi.fn(),
}));

const mockHosting = vi.hoisted(() => ({
  getByDomain: vi.fn(),
  markProvisioned: vi.fn(),
  markFailed: vi.fn(),
}));

vi.mock('@/lib/db.ts', () => mockDb);
vi.mock('@/lib/agenda-db.ts', () => ({
  ensureAgendaTables: vi.fn(),
}));
vi.mock('@/lib/asaas.ts', () => ({
  asaasService: mockAsaas,
}));
vi.mock('@/lib/whm.ts', () => ({
  whmService: mockWhm,
}));
vi.mock('@/lib/notifications.ts', () => ({
  notificationService: mockNotifications,
}));
vi.mock('@/lib/hosting-provisioning.ts', () => ({
  hostingProvisioningService: {
    getByDomain: mockHosting.getByDomain,
    markProvisioned: mockHosting.markProvisioned,
    markFailed: mockHosting.markFailed,
  },
  categorizeProvisioningError: vi.fn(),
}));
vi.mock('@/lib/scheduler-sync.ts', () => mockScheduler);
vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>();
  return {
    ...actual,
    connection: vi.fn(async () => undefined),
  };
});

import { NextRequest } from 'next/server';
import { signSessionToken, SESSION_COOKIE_NAME, hashPassword } from '@/lib/auth';
import { createCheckoutStatusToken } from '@/lib/checkout-token';
import { resetRateLimiterForTests } from '@/lib/rate-limit';
import { proxy } from '../../proxy';
import { GET as servicesGet, POST as servicesPost, DELETE as servicesDelete } from '@/app/api/services/route';
import { POST as prospectorPost } from '@/app/api/prospector/route';
import { POST as cobrancaNotifyPost } from '@/app/api/cobranca/notify/route';
import { POST as reputacaoSurveyPost } from '@/app/api/reputacao/survey/route';
import { POST as reputacaoReplyPost } from '@/app/api/reputacao/reply/route';
import { POST as orgModulesPost } from '@/app/api/organizations/modules/route';
import { POST as professionalsPost } from '@/app/api/agenda/professionals/route';
import { POST as commissionsPost } from '@/app/api/agenda/commissions/route';
import { POST as productsPost } from '@/app/api/agenda/products/route';
import { GET as checkoutStatusGet } from '@/app/api/checkout/status/route';
import { POST as checkoutUpgradePost } from '@/app/api/checkout/upgrade/route';
import { GET as checkoutUpgradeStatusGet } from '@/app/api/checkout/upgrade/status/route';
import { POST as leadsPost } from '@/app/api/leads/route';
import { POST as appointmentsPost } from '@/app/api/agenda/appointments/route';
import { DELETE as clientsDelete } from '@/app/api/agenda/clients/route';
import { POST as asaasWebhookPost } from '@/app/api/webhooks/asaas/route';
import { POST as whatsappWebhookPost } from '@/app/api/webhooks/whatsapp/route';
import { POST as loginPost } from '@/app/api/auth/login/route';
import { POST as changePasswordPost } from '@/app/api/auth/change-password/route';
import { recoverAbandonedWebhookEvents } from '@/lib/whatsapp-webhook-recovery';
import { recoverAbandonedAsaasEvents } from '@/lib/asaas-webhook-recovery';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const USER_1 = '33333333-3333-4333-8333-333333333333';
const PROF_A = '44444444-4444-4444-8444-444444444444';
const SVC_A = '55555555-5555-4555-8555-555555555555';
const SVC_B = '66666666-6666-4666-8666-666666666666';
const TEST_SECRET = 'test-auth-secret-32-chars-minimum-123456';

function authedRequest(
  url: string,
  method: string,
  token: string,
  body?: unknown,
  headers?: Record<string, string>
): NextRequest {
  return new NextRequest(url, {
    method,
    headers: {
      'content-type': 'application/json',
      cookie: `${SESSION_COOKIE_NAME}=${token}`,
      ...(headers || {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function unauthedRequest(url: string, method = 'GET', body?: unknown, headers?: Record<string, string>): NextRequest {
  return new NextRequest(url, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(headers || {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimiterForTests();
  savedEnv.AUTH_SECRET = process.env.AUTH_SECRET;
  savedEnv.API_SECRET_KEY = process.env.API_SECRET_KEY;
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || TEST_SECRET;
  process.env.API_SECRET_KEY = 'internal-n8n-secret-key-999';
  mockDb.query.mockResolvedValue({ rows: [], rowCount: 0 });
  mockDb.withTransaction.mockImplementation(async (work) => work({ query: mockDb.query }));
  mockHosting.getByDomain.mockResolvedValue(null);
  mockHosting.markProvisioned.mockResolvedValue(null);
  mockHosting.markFailed.mockResolvedValue(null);
});

afterEach(() => {
  if (savedEnv.AUTH_SECRET === undefined) delete process.env.AUTH_SECRET;
  else process.env.AUTH_SECRET = savedEnv.AUTH_SECRET;
  if (savedEnv.API_SECRET_KEY === undefined) delete process.env.API_SECRET_KEY;
  else process.env.API_SECRET_KEY = savedEnv.API_SECRET_KEY;
});

describe('Segurança — Rotas administrativas e operacionais sem sessão retornam 401', () => {
  it('GET /api/services, POST /api/prospector, cobranca/notify, reputacao/* exigem sessão', async () => {
    expect((await servicesGet(unauthedRequest('http://localhost/api/services'))).status).toBe(401);
    expect((await servicesPost(unauthedRequest('http://localhost/api/services', 'POST', { name: 'Corte' }))).status).toBe(401);
    expect((await servicesDelete(unauthedRequest(`http://localhost/api/services?id=${SVC_A}`, 'DELETE'))).status).toBe(401);
    expect((await prospectorPost(unauthedRequest('http://localhost/api/prospector', 'POST', { nicho: 'Salao', cidade: 'SP' }))).status).toBe(401);
    expect((await cobrancaNotifyPost(unauthedRequest('http://localhost/api/cobranca/notify', 'POST', { customerName: 'A', customerPhone: '1', stage: 'aviso_previo', value: 10 }))).status).toBe(401);
    expect((await reputacaoSurveyPost(unauthedRequest('http://localhost/api/reputacao/survey', 'POST', { clientName: 'A', clientPhone: '1' }))).status).toBe(401);
    expect((await reputacaoReplyPost(unauthedRequest('http://localhost/api/reputacao/reply', 'POST', { customerName: 'A', rating: 5, comment: 'Bom' }))).status).toBe(401);
  });
});

describe('Segurança — Isolamento multi-tenant em /api/services', () => {
  it('bloqueia DELETE cross-tenant retornando 403 sem chamar scheduler', async () => {
    const token = await signSessionToken({ userId: USER_1, email: 'owner@a.com', role: 'owner', name: 'Owner' });
    mockDb.query.mockResolvedValueOnce({
      rows: [{ organization_id: ORG_A, role: 'owner', organization_slug: 'org-a', organization_name: 'Org A' }],
    });

    const res = await servicesDelete(
      authedRequest(`http://localhost/api/services?id=${SVC_B}&orgId=${ORG_B}`, 'DELETE', token)
    );
    expect(res.status).toBe(403);
    expect(mockScheduler.deleteServiceFromScheduler).not.toHaveBeenCalled();
  });

  it('DELETE em registro de outra org (mesmo passando orgId válido) retorna 404 sem acionar scheduler', async () => {
    const token = await signSessionToken({ userId: USER_1, email: 'owner@a.com', role: 'owner', name: 'Owner' });
    mockDb.query
      .mockResolvedValueOnce({
        rows: [{ organization_id: ORG_A, role: 'owner', organization_slug: 'org-a', organization_name: 'Org A' }],
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // DELETE WHERE id = $1 AND organization_id = $2 RETURNING id

    const res = await servicesDelete(
      authedRequest(`http://localhost/api/services?id=${SVC_B}&orgId=${ORG_A}`, 'DELETE', token)
    );
    expect(res.status).toBe(404);
    expect(mockScheduler.deleteServiceFromScheduler).not.toHaveBeenCalled();
  });
});

describe('Segurança — /api/organizations/modules impede escalada de privilégio e módulos inválidos', () => {
  it('attendant tentando alterar enabled_modules → 403', async () => {
    const token = await signSessionToken({ userId: USER_1, email: 'att@a.com', role: 'attendant', name: 'Att' });
    mockDb.query.mockResolvedValueOnce({ rows: [{ id: USER_1, role: 'attendant' }] }); // auth.users
    mockDb.query.mockResolvedValueOnce({ rows: [{ role: 'attendant' }] }); // organization_members

    const res = await orgModulesPost(
      authedRequest('http://localhost/api/organizations/modules', 'POST', token, {
        orgId: ORG_A,
        module: 'agenda',
        enabled: true,
      })
    );
    expect(res.status).toBe(403);
  });

  it('owner tentando injetar módulo fora da allowlist (combo) → 400', async () => {
    const token = await signSessionToken({ userId: USER_1, email: 'owner@a.com', role: 'owner', name: 'Owner' });
    mockDb.query.mockResolvedValueOnce({ rows: [{ id: USER_1, role: 'owner' }] });
    mockDb.query.mockResolvedValueOnce({ rows: [{ role: 'owner' }] });

    const res = await orgModulesPost(
      authedRequest('http://localhost/api/organizations/modules', 'POST', token, {
        orgId: ORG_A,
        module: 'combo',
        enabled: true,
      })
    );
    expect(res.status).toBe(400);
  });
});

describe('Segurança — IDOR em /api/agenda/professionals, commissions e products', () => {
  it('professionals: rejeita serviceIds pertencentes a outra organização (403) e atualização de ID alheio (404)', async () => {
    const token = await signSessionToken({ userId: USER_1, email: 'owner@a.com', role: 'owner', name: 'Owner' });
    mockDb.query.mockImplementation(async (sql: string) => {
      const s = String(sql);
      if (s.includes('FROM auth.users')) {
        return { rows: [{ id: USER_1, role: 'owner' }] };
      }
      if (s.includes('FROM public.organization_members')) {
        return { rows: [{ organization_id: ORG_A, role: 'owner', organization_slug: 'org-a', organization_name: 'Org A' }] };
      }
      if (s.includes('INSERT INTO professionals')) {
        return { rows: [{ id: PROF_A }], rowCount: 1 };
      }
      if (s.includes('FROM services WHERE id = ANY')) {
        return { rows: [{ id: SVC_A, name: 'Corte' }] }; // apenas SVC_A pertence a ORG_A
      }
      if (s.includes('UPDATE professionals')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    });

    const resServiceIdor = await professionalsPost(
      authedRequest('http://localhost/api/agenda/professionals', 'POST', token, {
        name: 'Prof A',
        serviceIds: [SVC_A, SVC_B],
      })
    );
    expect(resServiceIdor.status).toBe(403);

    const resProfIdor = await professionalsPost(
      authedRequest('http://localhost/api/agenda/professionals', 'POST', token, {
        id: PROF_A,
        name: 'Prof Alheio',
      })
    );
    expect(resProfIdor.status).toBe(404);
  });

  it('commissions e products bloqueiam quantidade/valor inválido (400) e profissional alheio (404)', async () => {
    const token = await signSessionToken({ userId: USER_1, email: 'owner@a.com', role: 'owner', name: 'Owner' });
    mockDb.query.mockImplementation(async (sql: string) => {
      const s = String(sql);
      if (s.includes('FROM auth.users')) {
        return { rows: [{ id: USER_1, role: 'owner' }] };
      }
      if (s.includes('FROM public.organization_members')) {
        return { rows: [{ organization_id: ORG_A, role: 'owner', organization_slug: 'org-a', organization_name: 'Org A' }] };
      }
      return { rows: [], rowCount: 0 };
    });

    const resNegProd = await productsPost(
      authedRequest('http://localhost/api/agenda/products', 'POST', token, {
        action: 'record_sale',
        productId: SVC_A,
        quantity: -2,
      })
    );
    expect(resNegProd.status).toBe(400);

    const resForeignProf = await commissionsPost(
      authedRequest('http://localhost/api/agenda/commissions', 'POST', token, {
        action: 'create',
        professionalId: PROF_A,
        description: 'Bônus',
        commissionAmount: 50,
      })
    );
    expect(resForeignProf.status).toBe(404);
  });
});

describe('Segurança — Checkout status WHM e Upgrade prototype safety', () => {
  it('/api/checkout/status bloqueia provisionamento WHM sem statusToken válido (403)', async () => {
    const res = await checkoutStatusGet(
      unauthedRequest(
        'http://localhost/api/checkout/status?paymentId=pay_123456&domain=attacker.com&planId=hospedagem_empresarial'
      )
    );
    expect(res.status).toBe(403);
    expect(mockWhm.createAccount).not.toHaveBeenCalled();
  });

  it('/api/checkout/status le provisionamento persistido e nao chama o WHM diretamente (delegado ao outbox)', async () => {
    const token = createCheckoutStatusToken({
      paymentId: 'pay_unique_777',
      domain: 'cliente.com.br',
      planId: 'hospedagem_empresarial',
      email: 'cli@cliente.com.br',
      cycle: 'monthly',
    });

    mockAsaas.getPayment.mockResolvedValue({
      id: 'pay_unique_777',
      status: 'RECEIVED',
      value: 149.9,
      externalReference: 'hosting:hospedagem_empresarial:cliente.com.br',
    });

    // Registro ja persistido como ativo pelo trabalhador de outbox (provisionamento
    // e disparado assincronamente; o status route apenas le o estado persistido).
    mockHosting.getByDomain.mockResolvedValue({
      id: 'host_1',
      organization_id: ORG_A,
      asaas_subscription_id: 'sub_1',
      domain: 'cliente.com.br',
      username: 'cliente',
      package: 'top_empresarial',
      server_ip: '1.2.3.4',
      cpanel_url: 'https://server:2083',
      status: 'active',
      last_error: null,
      created_at: new Date(),
      updated_at: new Date(),
    });

    const url = `http://localhost/api/checkout/status?paymentId=pay_unique_777&domain=cliente.com.br&planId=hospedagem_empresarial&statusToken=${encodeURIComponent(token)}`;
    const res1 = await checkoutStatusGet(unauthedRequest(url));
    const body1 = await res1.json();
    expect(res1.status).toBe(200);
    expect(body1.isPaid).toBe(true);
    expect(body1.provisioning?.domain).toBe('cliente.com.br');
    expect(body1.provisioning?.rawResponse).toBeUndefined();
    // O status route nao provisiona o WHM diretamente (delegado ao trabalhador de outbox)
    expect(mockWhm.createAccount).not.toHaveBeenCalled();
    expect(mockNotifications.notifyNewHostingOrder).not.toHaveBeenCalled();

    // Segunda consulta de polling reutiliza o estado persistido sem criar conta duplicada
    const res2 = await checkoutStatusGet(unauthedRequest(url));
    expect(res2.status).toBe(200);
    expect(mockWhm.createAccount).not.toHaveBeenCalled();
  });

  it('/api/checkout/upgrade rejeita planId inválido (__proto__) com 400', async () => {
    const token = await signSessionToken({ userId: USER_1, email: 'owner@a.com', role: 'owner', name: 'Owner' });
    const res = await checkoutUpgradePost(
      authedRequest('http://localhost/api/checkout/upgrade', 'POST', token, {
        planId: '__proto__',
        cycle: 'monthly',
      })
    );
    expect(res.status).toBe(400);
  });
});

describe('Segurança — Proxy x-api-key restrito e SQL válido em workers de recuperação', () => {
  it('x-api-key não dá bypass para /api/leads ou /api/services, apenas /api/agent-config e /api/ai-brain', async () => {
    const resLeads = await proxy(
      unauthedRequest('http://localhost/api/leads', 'GET', undefined, { 'x-api-key': 'internal-n8n-secret-key-999' })
    );
    expect(resLeads.status).toBe(401);

    const resAgentConfig = await proxy(
      unauthedRequest('http://localhost/api/agent-config', 'GET', undefined, { 'x-api-key': 'internal-n8n-secret-key-999' })
    );
    expect(resAgentConfig.status).not.toBe(401);

    const resAgentConfigPost = await proxy(
      unauthedRequest('http://localhost/api/agent-config', 'POST', undefined, { 'x-api-key': 'internal-n8n-secret-key-999' })
    );
    expect(resAgentConfigPost.status).toBe(401);
  });

  it('queries de recuperação usam CTE MATERIALIZED + FOR UPDATE SKIP LOCKED', async () => {
    mockDb.query.mockResolvedValue({ rows: [] });
    await recoverAbandonedWebhookEvents();
    await recoverAbandonedAsaasEvents();

    const sqls = mockDb.query.mock.calls.map((c) => String(c[0]));
    expect(sqls.some((s) => s.includes('AS MATERIALIZED') && s.includes('FOR UPDATE SKIP LOCKED'))).toBe(true);
    expect(sqls.some((s) => s.includes('WHERE id IN'))).toBe(false);
  });
});

describe('Segurança — Rate limiting no login e limpeza de must_change_password', () => {
  it('retorna 429 após exceder 20 tentativas rápidas de login para mesmo IP e e-mail', async () => {
    mockDb.query.mockResolvedValue({ rows: [] });
    for (let i = 0; i < 20; i++) {
      const req = new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
        body: JSON.stringify({ email: 'alvo@teste.com', password: 'errada' }),
      });
      const r = await loginPost(req);
      expect(r.status).toBe(401);
    }

    const blockedReq = new NextRequest('http://localhost/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
      body: JSON.stringify({ email: 'alvo@teste.com', password: 'errada' }),
    });
    const blockedRes = await loginPost(blockedReq);
    expect(blockedRes.status).toBe(429);
  });

  it('/api/auth/change-password limpa must_change_password = false ao atualizar a senha', async () => {
    const token = await signSessionToken({ userId: USER_1, email: 'user@teste.com', role: 'owner', name: 'User' });
    const oldHash = hashPassword('TempPass123!');
    mockDb.query
      .mockResolvedValueOnce({ rows: [{ id: USER_1, email: 'user@teste.com', password_hash: oldHash }] })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 });

    const res = await changePasswordPost(
      authedRequest('http://localhost/api/auth/change-password', 'POST', token, {
        currentPassword: 'TempPass123!',
        newPassword: 'NovaSenhaForte!2026',
        confirmPassword: 'NovaSenhaForte!2026',
      })
    );
    expect(res.status).toBe(200);
    const updateSql = String(mockDb.query.mock.calls[1][0]);
    expect(updateSql).toContain('must_change_password = false');
    expect(updateSql).toContain('password_changed_at = NOW()');
  });
});

describe('Revisão Integral — Open Redirect, Validação de UUID/JSON e Integridade', () => {
  it('proxy bloqueia Open Redirect em /login?redirect=https://evil.com e //evil.com', async () => {
    const token = await signSessionToken({ userId: USER_1, email: 'owner@a.com', role: 'super_admin', name: 'Admin' });
    const res1 = await proxy(authedRequest('https://hub.agillex.com.br/login?redirect=https://evil.com', 'GET', token));
    expect(res1.status).toBe(307);
    expect(res1.headers.get('location')).toBe('https://hub.agillex.com.br/');

    const res2 = await proxy(authedRequest('https://hub.agillex.com.br/login?redirect=//evil.com', 'GET', token));
    expect(res2.status).toBe(307);
    expect(res2.headers.get('location')).toBe('https://hub.agillex.com.br/');
  });

  it('/api/checkout/upgrade/status rejeita intentId malformado com 400 (evita erro 22P02 / 500)', async () => {
    const token = await signSessionToken({ userId: USER_1, email: 'owner@a.com', role: 'owner', name: 'Owner' });
    const res = await checkoutUpgradeStatusGet(
      authedRequest('http://localhost/api/checkout/upgrade/status?intentId=not-a-uuid', 'GET', token)
    );
    expect(res.status).toBe(400);
    expect(mockDb.query).not.toHaveBeenCalled();
  });

  it('/api/leads e /api/agenda/appointments rejeitam UUID inválido / data impossível com 400', async () => {
    const token = await signSessionToken({ userId: USER_1, email: 'owner@a.com', role: 'owner', name: 'Owner' });
    mockDb.query.mockImplementation(async (sql: string) => {
      const s = String(sql);
      if (s.includes('FROM auth.users')) return { rows: [{ id: USER_1, role: 'owner' }] };
      if (s.includes('FROM public.organization_members')) {
        return { rows: [{ organization_id: ORG_A, role: 'owner', organization_slug: 'org-a', organization_name: 'Org A', id: ORG_A }] };
      }
      return { rows: [], rowCount: 0 };
    });

    const badLeadMsgRes = await leadsPost(
      authedRequest('http://localhost/api/leads', 'POST', token, {
        orgId: ORG_A,
        message: { leadId: 'bad-id', content: 'Olá' },
      })
    );
    expect(badLeadMsgRes.status).toBe(400);

    const badAptIdRes = await appointmentsPost(
      authedRequest('http://localhost/api/agenda/appointments', 'POST', token, {
        orgId: ORG_A,
        appointmentId: 'not-uuid-not-num',
        action: 'update_status',
        status: 'confirmed',
      })
    );
    expect(badAptIdRes.status).toBe(400);

    const badDateRes = await appointmentsPost(
      authedRequest('http://localhost/api/agenda/appointments', 'POST', token, {
        orgId: ORG_A,
        appointmentId: SVC_A,
        action: 'reschedule',
        date: '2026-02-31',
        time: '10:00',
      })
    );
    expect(badDateRes.status).toBe(400);
  });

  it('/api/agenda/clients DELETE retorna 404 para cliente inexistente no workspace', async () => {
    const token = await signSessionToken({ userId: USER_1, email: 'owner@a.com', role: 'owner', name: 'Owner' });
    mockDb.query.mockImplementation(async (sql: string) => {
      const s = String(sql);
      if (s.includes('FROM auth.users')) return { rows: [{ id: USER_1, role: 'owner' }] };
      if (s.includes('FROM public.organization_members')) {
        return { rows: [{ organization_id: ORG_A, role: 'owner', organization_slug: 'org-a', organization_name: 'Org A' }] };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await clientsDelete(
      authedRequest(`http://localhost/api/agenda/clients?id=${SVC_B}&orgId=${ORG_A}`, 'DELETE', token)
    );
    expect(res.status).toBe(404);
  });

  it('/api/webhooks/asaas extrai planId real de hospedagem do externalReference no outbox', async () => {
    const savedToken = process.env.ASAAS_WEBHOOK_TOKEN;
    process.env.ASAAS_WEBHOOK_TOKEN = 'asaas-sec-token-123';
    try {
      const capturedQueries: Array<{ sql: string; params: unknown[] }> = [];
      mockDb.withTransaction.mockImplementation(async (work) => {
        const client = {
          query: vi.fn(async (sql: string, params: unknown[] = []) => {
            const s = String(sql);
            capturedQueries.push({ sql: s, params });
            if (s.includes("SET status = 'processing'") && s.includes('RETURNING id')) {
              return { rows: [{ id: 'row-1' }], rowCount: 1 };
            }
            return { rows: [], rowCount: 1 };
          }),
        };
        return work(client as any);
      });

      const req = new Request('http://localhost/api/webhooks/asaas', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'asaas-access-token': 'asaas-sec-token-123' },
        body: JSON.stringify({
          id: 'evt-hosting-plan-check',
          event: 'PAYMENT_RECEIVED',
          payment: {
            id: 'pay_h1',
            value: 149.9,
            description: 'Hospedagem AllLogic - Hospedagem Empresarial (Mensal) - Domínio: meudominio.com.br',
            externalReference: 'hosting:hospedagem_empresarial:meudominio.com.br',
          },
        }),
      });
      const res = await asaasWebhookPost(req);
      expect(res.status).toBe(200);
      const outboxInsert = capturedQueries.find(
        (q) => q.sql.includes('INSERT INTO public.asaas_webhook_outbox') && q.params[1] === 'whm_create_account'
      );
      expect(outboxInsert).toBeTruthy();
      expect(JSON.parse(String(outboxInsert!.params[3])).planId).toBe('hospedagem_empresarial');
    } finally {
      if (savedToken === undefined) delete process.env.ASAAS_WEBHOOK_TOKEN;
      else process.env.ASAAS_WEBHOOK_TOKEN = savedToken;
    }
  });

  it('/api/webhooks/whatsapp trata payload com tipos não-string sem TypeError 500', async () => {
    mockDb.query.mockImplementation(async (sql: string) => {
      if (String(sql).includes('FROM public.evolution_api_instances')) {
        const cryptoMod = await import('crypto');
        const salt = '0011223344556677';
        const hash = cryptoMod.scryptSync('wa-secret-key', salt, 64).toString('hex');
        return {
          rows: [{
            id: 'inst-1',
            instance_name: 'inst-a',
            organization_id: ORG_A,
            webhook_key_hash: `${salt}:${hash}`,
            active: true,
            revoked_at: null,
          }],
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await whatsappWebhookPost(
      unauthedRequest(
        'http://localhost/api/webhooks/whatsapp',
        'POST',
        { phone: 1234567890, message: { text: 'obj' } },
        { 'x-api-key': 'wa-secret-key' }
      )
    );
    expect(res.status).toBe(400);
  });
});
