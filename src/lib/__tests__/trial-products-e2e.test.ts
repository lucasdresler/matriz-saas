import { describe, it, expect, vi, beforeEach } from 'vitest';

const insertedOrgs: Array<{ plan: string; category: string; enabledModules: string[] }> = [];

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
  categorizeProvisioningError: vi.fn(() => 'unknown'),
}));

vi.mock('@/lib/notifications', () => ({
  notificationService: {
    notifyNewHostingOrder: vi.fn().mockResolvedValue(undefined),
    notifyTrialWelcome: vi.fn().mockResolvedValue(true),
    notifyNewTrialLead: vi.fn().mockResolvedValue(undefined),
    notifyTrialModuleAdded: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('@/lib/auth', () => ({
  generateTemporaryPassword: vi.fn(() => 'TempPass123!'),
  hashPassword: vi.fn(async () => '$hashed$'),
  verifyPassword: vi.fn(async () => true),
  signSessionToken: vi.fn(async () => 'token'),
  verifySessionToken: vi.fn(async () => null),
}));

vi.mock('@/lib/db', () => ({
  query: vi.fn(),
  withTransaction: vi.fn(async (fn: (client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount: number }> }) => Promise<unknown>) => {
    const client = {
      query: async (sql: string, params: unknown[] = []) => {
        if (sql.includes('INSERT INTO auth.users')) {
          return { rows: [{ id: 'user-uuid-1' }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO public.organizations')) {
          insertedOrgs.push({
            category: String(params[2]),
            plan: String(params[3]),
            enabledModules: [...(params[6] as string[])],
          });
          return { rows: [{ id: 'org-uuid-1', created_at: new Date('2026-12-21T00:00:00Z') }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
    };
    return fn(client);
  }),
}));

import { POST as checkoutPost } from '@/app/api/checkout/route';
import { getPlanIncludedModules, SAAS_PLANS } from '@/types/pricing';

describe('Trial 14 dias — provisionamento exato dos 6 produtos Agillex', () => {
  beforeEach(() => {
    insertedOrgs.length = 0;
  });

  const cases: Array<{ planId: string; expectedModules: string[] }> = [
    { planId: 'combo', expectedModules: ['agenda', 'atendimento', 'crm', 'cobranca'] },
    { planId: 'destrava', expectedModules: ['agenda', 'atendimento', 'crm', 'reputacao'] },
    { planId: 'agenda_inicial', expectedModules: ['agenda'] },
    { planId: 'starter', expectedModules: ['atendimento', 'crm'] },
    { planId: 'atende-combo', expectedModules: ['agenda', 'atendimento', 'crm'] },
    { planId: 'cobranca-start', expectedModules: ['cobranca'] },
    { planId: 'reputacao-start', expectedModules: ['reputacao'] },
    { planId: 'ged-start', expectedModules: ['ged'] },
  ];

  it.each(cases)('provisiona exatamente os módulos esperados para $planId', async ({ planId, expectedModules }) => {
    const plan = SAAS_PLANS[planId];
    expect(plan).toBeDefined();
    expect(getPlanIncludedModules(plan)).toEqual(expectedModules);

    const request = new Request('https://hub.agillex.com.br/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: `QA ${planId}`,
        email: `qa-${planId}@example.invalid`,
        phone: '11999990000',
        cpfCnpj: '52998224725',
        companyName: `Empresa ${planId}`,
        planId,
        isTrial: true,
      }),
    });

    const response = await checkoutPost(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.status).toBe('trial');
    expect(body.plan).toBe(plan.name);
    expect(insertedOrgs).toHaveLength(1);
    expect(insertedOrgs[0].plan).toBe(plan.name);
    expect(insertedOrgs[0].enabledModules).toEqual(expectedModules);
  });
});
