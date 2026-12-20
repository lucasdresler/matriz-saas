import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/db.ts', () => ({
  withTransaction: vi.fn(async (work: any) => {
    const client = { query: vi.fn() };
    return work(client);
  }),
  query: vi.fn(),
}));

import { withTransaction } from '@/lib/db';
import { activatePaidTrialUpgrade } from '@/lib/trial-upgrade';

const mockWithTransaction = withTransaction as ReturnType<typeof vi.fn>;

const intentId = '11111111-1111-1111-1111-111111111111';
const orgId = 'org-a';
const userId = 'user-1';
const customerId = 'asaas-cust-1';
const email = 'cliente@exemplo.com.br';

function intentRow(overrides: any = {}) {
  return {
    id: intentId,
    organization_id: orgId,
    user_id: userId,
    asaas_customer_id: customerId,
    asaas_subscription_id: null,
    plan_id: 'starter',
    billing_cycle: 'monthly',
    status: 'pending',
    expected_value: overrides.expected_value ?? 99.90,
    expected_currency: 'BRL',
    slug: 'cliente-teste',
    email,
  };
}

const clientQueries: Record<string, any> = {};

function mockClient(queries: Record<string, any>) {
  Object.assign(clientQueries, queries);
  mockWithTransaction.mockImplementation(async (work: any) => {
    const client = { query: vi.fn((sql: string, params?: any[]) => {
      for (const key of Object.keys(queries)) {
        if (sql.includes(key)) {
          const q = queries[key];
          const result = typeof q === 'function' ? q(params) : q;
          return Promise.resolve(result);
        }
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    }) };
    return work(client);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.keys(clientQueries).forEach((k) => delete clientQueries[k]);
});

describe('trial-upgrade — snapshot de preço (P3)', () => {
  it('pagamento com valor diferente do snapshot registrado na intenção → rejeita', async () => {
    mockClient({
      'agillex_checkout_intents i': () => ({ rows: [intentRow({ expected_value: 99.90 })], rowCount: 1 }),
    });
    await expect(
      activatePaidTrialUpgrade({
        externalReference: intentId,
        customerId,
        paymentValue: 199.90,
      })
    ).rejects.toThrow(/não corresponde ao valor registrado na intenção/);
  });

  it('pagamento com valor igual ao snapshot → ativa o upgrade', async () => {
    mockClient({
      'agillex_checkout_intents i': () => ({ rows: [intentRow({ expected_value: 99.90 })], rowCount: 1 }),
      'public.leads': () => ({ rows: [{ id: 'lead-1' }], rowCount: 1 }),
      'public.organizations': () => ({ rows: [], rowCount: 1 }),
      'public.agillex_checkout_intents': () => ({ rows: [], rowCount: 1 }),
    });
    await expect(
      activatePaidTrialUpgrade({
        externalReference: intentId,
        customerId,
        paymentValue: 99.90,
      })
    ).resolves.toBe(true);
  });

  it('intençao sem snapshot (expected_value nulo) usa preço do plano como fallback transitório', async () => {
    mockClient({
      'agillex_checkout_intents i': () => ({
        rows: [intentRow({ expected_value: null })],
        rowCount: 1,
      }),
      'public.leads': () => ({ rows: [{ id: 'lead-1' }], rowCount: 1 }),
      'public.organizations': () => ({ rows: [], rowCount: 1 }),
      'public.agillex_checkout_intents': () => ({ rows: [], rowCount: 1 }),
    });
    await expect(
      activatePaidTrialUpgrade({
        externalReference: intentId,
        customerId,
        paymentValue: 99.90, // starter priceMonthly
      })
    ).resolves.toBe(true);
  });

  it('assinatura/externalReference incompatível (sem UUID e sem subscriptionId) → falso', async () => {
    const res = await activatePaidTrialUpgrade({
      externalReference: 'nao-e-um-uuid',
      customerId,
      paymentValue: 99.90,
    });
    expect(res).toBe(false);
  });

  it('cliente do pagamento diferente da intenção → rejeita', async () => {
    mockClient({
      'agillex_checkout_intents i': () => ({ rows: [intentRow()], rowCount: 1 }),
    });
    await expect(
      activatePaidTrialUpgrade({
        externalReference: intentId,
        customerId: 'outro-cliente',
        paymentValue: 99.90,
      })
    ).rejects.toThrow(/não corresponde à intenção/);
  });

  it('plano não elegível (hospedagem/domínio) → rejeita', async () => {
    mockClient({
      'agillex_checkout_intents i': () => ({
        rows: [{ ...intentRow(), plan_id: 'hospedagem_essencial', expected_value: 29.90 }],
        rowCount: 1,
      }),
    });
    await expect(
      activatePaidTrialUpgrade({
        externalReference: intentId,
        customerId,
        paymentValue: 29.90,
      })
    ).rejects.toThrow(/não é elegível/);
  });

  it('intenção não encontrada → falso', async () => {
    mockClient({
      'agillex_checkout_intents i': () => ({ rows: [], rowCount: 0 }),
    });
    const res = await activatePaidTrialUpgrade({
      externalReference: intentId,
      customerId,
      paymentValue: 99.90,
    });
    expect(res).toBe(false);
  });
});
