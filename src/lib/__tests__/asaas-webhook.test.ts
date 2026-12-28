import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/db.ts', () => ({
  withTransaction: vi.fn(),
  query: vi.fn(),
}));
vi.mock('@/lib/env.ts', () => ({
  requireEnv: vi.fn((name: string) => {
    const value = process.env[name];
    if (!value || value.length === 0) {
      throw new Error(`Variável de ambiente obrigatória não definida: ${name}`);
    }
    return value;
  }),
  optionalEnv: vi.fn((name: string) => process.env[name] || undefined),
}));
vi.mock('@/lib/asaas-outbox.ts', () => ({
  insertOutboxEntries: vi.fn(),
}));

import { requireEnv } from '@/lib/env';
import { withTransaction } from '@/lib/db';
import { query } from '@/lib/db';
import { insertOutboxEntries } from '@/lib/asaas-outbox';
import { POST } from '@/app/api/webhooks/asaas/route';
import { secureAsaasTokenCompare } from '@/lib/asaas-security';
import { hashAffiliatePricingSnapshot } from '@/lib/affiliate-referral';

const mockRequireEnv = requireEnv as ReturnType<typeof vi.fn>;
const mockWithTransaction = withTransaction as ReturnType<typeof vi.fn>;
const mockQuery = query as ReturnType<typeof vi.fn>;
const mockInsertOutboxEntries = insertOutboxEntries as ReturnType<typeof vi.fn>;
let mockTransactionalQuery: ReturnType<typeof vi.fn> | null = null;

const intentId = '11111111-1111-1111-1111-111111111111';
const affiliatePricingSnapshot = {
  schemaVersion: 1 as const,
  planId: 'atende_starter',
  category: 'saas' as const,
  billingCycle: 'monthly' as const,
  originalAmountCents: 9990,
  eligibleAmountCents: 9990,
  commissionRateBps: 2000,
  currency: 'BRL' as const,
  pricingSource: 'checkout_catalog_v1',
};
const affiliateReferenceRow = {
  affiliate_code: 'AL-A1B2C3D4',
  plan_id: 'atende_starter',
  category: 'saas',
  billing_cycle: 'monthly',
  pricing_snapshot: affiliatePricingSnapshot,
  snapshot_hash: hashAffiliatePricingSnapshot(affiliatePricingSnapshot),
  snapshot_version: 1,
  manual_lead_protocol: null,
};

const basePayload = {
  id: 'evt-1',
  event: 'PAYMENT_CONFIRMED',
  payment: {
    id: 'pay-1',
    externalReference: intentId,
    customer: 'asaas-cust-1',
    value: 99.90,
    mobilePhone: '5511999999999',
    customerName: 'Cliente Teste',
    description: 'Assinatura Atende Starter (Mensal) - Agillex',
    clientEmail: 'cliente@exemplo.com.br',
  },
  subscription: { id: 'sub-1', externalReference: intentId },
};

const hostingPayload = {
  ...basePayload,
  id: 'evt-hosting',
  payment: {
    ...basePayload.payment,
    description: 'Hospedagem AllLogic - Domínio: exemplo.com.br',
  },
};

function makeRequest(headers: Record<string, string>, payload: any) {
  return {
    headers: { get: (k: string) => headers[k] },
    json: async () => payload,
  } as any;
}

function buildClient(claimRowCount: number, statusAfterSelect: string) {
  mockWithTransaction.mockImplementation(async (work: any) => {
    const clientQuery = vi.fn((sql: string, params?: any[]) => {
      if (String(sql).includes('INSERT INTO public.affiliate_payment_installment_snapshots')) {
        return Promise.resolve({ rows: [{ snapshot_hash: params?.[13] }], rowCount: 1 });
      }
      if (String(sql).includes('INSERT INTO public.asaas_webhook_events')) {
        return Promise.resolve({ rows: [], rowCount: 1 });
      }
      if (String(sql).includes("SET status = 'processing'") && String(sql).includes('RETURNING id')) {
        return Promise.resolve({ rows: claimRowCount > 0 ? [{ id: 'claim-1' }] : [], rowCount: claimRowCount });
      }
      if (String(sql).includes("SELECT status FROM public.asaas_webhook_events")) {
        return Promise.resolve({ rows: [{ status: statusAfterSelect }] });
      }
      if (String(sql).includes("SET status = 'processed'")) {
        return Promise.resolve({ rows: [], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    mockTransactionalQuery = clientQuery;
    return work({ query: clientQuery });
  });
}

function failingTransaction() {
  mockWithTransaction.mockImplementation(async () => {
    throw new Error('falha de persistência');
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockTransactionalQuery = null;
  process.env.ASAAS_WEBHOOK_TOKEN = 'test-webhook-token-with-more-than-32-chars';
  delete process.env.NEXT_PHASE;
  mockInsertOutboxEntries.mockResolvedValue(undefined);
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  mockRequireEnv.mockImplementation((name: string) => {
    const value = process.env[name];
    if (!value || value.length === 0) {
      throw new Error(`Variável de ambiente obrigatória não definida: ${name}`);
    }
    return value;
  });
});

afterEach(() => {
  delete process.env.ASAAS_WEBHOOK_TOKEN;
  delete process.env.NEXT_PHASE;
});

describe('webhooks/asaas — A-1 persistência + processamento em segundo plano', () => {
  it('token de cabeçalho ausente (com token do servidor configurado) → 401 (falha fechada)', async () => {
    const res = await POST(makeRequest({}, basePayload));
    expect(res.status).toBe(401);
  });

  it('ASAAS_WEBHOOK_TOKEN não configurada no servidor → 503', async () => {
    mockRequireEnv.mockImplementationOnce(() => {
      throw new Error('Variável de ambiente obrigatória não definida: ASAAS_WEBHOOK_TOKEN');
    });
    const res = await POST(
      makeRequest({ 'asaas-access-token': 'qualquer-coisa' }, basePayload),
    );
    expect(res.status).toBe(503);
  });

  it('token inválido → 401', async () => {
    const res = await POST(
      makeRequest({ 'asaas-access-token': 'token-errado' }, basePayload),
    );
    expect(res.status).toBe(401);
  });

  it('comparação segura: token válido é aceito e token diferente rejeitado', async () => {
    const valido = process.env.ASAAS_WEBHOOK_TOKEN!;
    expect(secureAsaasTokenCompare(valido, valido)).toBe(true);
    expect(secureAsaasTokenCompare(valido, 'outro-token')).toBe(false);
    expect(secureAsaasTokenCompare('a'.repeat(33), 'b'.repeat(33))).toBe(false);
    buildClient(1, 'received');
    mockInsertOutboxEntries.mockResolvedValue(undefined);
    const res = await POST(
      makeRequest({ 'asaas-access-token': valido }, basePayload),
    );
    expect(res.status).toBe(200);
  });

  it('evento persistido e resposta HTTP 200 após confirmação de persistência', async () => {
    buildClient(1, 'received');
    mockInsertOutboxEntries.mockResolvedValue(undefined);

    const res = await POST(
      makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, basePayload),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.received).toBe(true);
    expect(body.duplicate).toBeUndefined();
    // Persistência confirmada (commit) antes da resposta: outbox enfileirado.
    expect(mockInsertOutboxEntries).toHaveBeenCalledTimes(1);
  });

  it('falha na persistência → HTTP 500, sem resposta 200', async () => {
    failingTransaction();
    const res = await POST(
      makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, basePayload),
    );
    expect(res.status).toBe(500);
    expect(mockInsertOutboxEntries).not.toHaveBeenCalled();
  });

  it('evento duplicado → HTTP 200 sem enfileirar efeitos novamente', async () => {
    buildClient(0, 'processed');
    const res = await POST(
      makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, basePayload),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.duplicate).toBe(true);
    expect(mockInsertOutboxEntries).not.toHaveBeenCalled();
  });

  it('concorrência: segunda requisição do mesmo evento não enfileira efeitos duplicados', async () => {
    const claims = [1, 0];
    let call = 0;
    mockWithTransaction.mockImplementation(async (work: any) => {
      const c = claims[call++];
      const client = {
        query: vi.fn((sql: string) => {
          if (String(sql).includes('INSERT INTO public.asaas_webhook_events')) {
            return Promise.resolve({ rows: [], rowCount: 1 });
          }
          if (String(sql).includes("SET status = 'processing'") && String(sql).includes('RETURNING id')) {
            return Promise.resolve({ rows: c > 0 ? [{ id: 'claim-' + c }] : [], rowCount: c });
          }
          if (String(sql).includes("SELECT status FROM public.asaas_webhook_events")) {
            return Promise.resolve({ rows: [{ status: 'processed' }] });
          }
          return Promise.resolve({ rows: [], rowCount: 0 });
        }),
      };
      return work(client);
    });

    const headers = { 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! };
    const res1 = await POST(makeRequest(headers, basePayload));
    const res2 = await POST(makeRequest(headers, basePayload));

    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    const body2 = await res2.json();
    expect(body2.duplicate).toBe(true);
    expect(mockInsertOutboxEntries).toHaveBeenCalledTimes(1);
  });

  it('evento de pagamento confirmado enfileira outbox (trial upgrade + whatsapp)', async () => {
    buildClient(1, 'received');
    const res = await POST(
      makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, basePayload),
    );
    expect(res.status).toBe(200);
    expect(mockInsertOutboxEntries).toHaveBeenCalledTimes(1);
    const entries = mockInsertOutboxEntries.mock.calls[0][1];
    const types = entries.map((e: any) => e.effect_type);
    expect(types).toContain('trial_upgrade_activation');
    expect(types).toContain('whatsapp_notification');
    const keys = entries.map((e: any) => e.idempotency_key);
    expect(keys.every((k: string) => k.startsWith(`asaas:outbox:evt-1:`))).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('persiste snapshot por cobrança, mas mantém emissão financeira v2 bloqueada até o receptor ser compatível', async () => {
    buildClient(1, 'received');
    mockQuery.mockResolvedValue({
      rows: [affiliateReferenceRow],
      rowCount: 1,
    });
    delete process.env.ALLLOGIC_PARTNERS_WEBHOOK_URL;
    delete process.env.ALLLOGIC_PARTNERS_WEBHOOK_SECRET;

    const receivedPayload = { ...basePayload, event: 'PAYMENT_RECEIVED', payment: { ...basePayload.payment, paymentDate: '2026-12-17T12:00:00.000Z' } };
    const res = await POST(
      makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, receivedPayload),
    );
    expect(res.status).toBe(200);
    const entries = mockInsertOutboxEntries.mock.calls[0][1];
    expect(entries.some((entry: any) => entry.effect_type === 'affiliate_commission')).toBe(false);
    expect(mockTransactionalQuery).not.toBeNull();
    const snapshotInsert = mockTransactionalQuery!.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO public.affiliate_payment_installment_snapshots'),
    );
    expect(snapshotInsert).toBeDefined();
    expect(snapshotInsert![1]).toEqual(expect.arrayContaining(['pay-1', 'evt-1', 'AL-A1B2C3D4']));
    expect(snapshotInsert![1][10]).toBe(99.9);
    expect(mockInsertOutboxEntries).toHaveBeenCalled();
    const requiredNames = mockRequireEnv.mock.calls.map((call) => String(call[0]));
    expect(requiredNames).not.toContain('ALLLOGIC_PARTNERS_WEBHOOK_URL');
    expect(requiredNames).not.toContain('ALLLOGIC_PARTNERS_WEBHOOK_SECRET');
  });

  it('enfileira conversão do lead manual apenas em PAYMENT_RECEIVED', async () => {
    buildClient(1, 'received');
    mockQuery.mockResolvedValue({
      rows: [{ ...affiliateReferenceRow, manual_lead_protocol: 'ALP-20261217-A1B2C3D4' }],
      rowCount: 1,
    });
    const confirmed = await POST(makeRequest(
      { 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! },
      { ...basePayload, event: 'PAYMENT_CONFIRMED' },
    ));
    expect(confirmed.status).toBe(200);
    let entries = mockInsertOutboxEntries.mock.calls[0][1];
    expect(entries.some((entry: any) => entry.effect_type === 'affiliate_lead_conversion')).toBe(false);

    vi.clearAllMocks();
    mockInsertOutboxEntries.mockResolvedValue(undefined);
    mockRequireEnv.mockImplementation((name: string) => {
      const value = process.env[name];
      if (!value) throw new Error('Variável de ambiente obrigatória não definida: ' + name);
      return value;
    });
    mockQuery.mockResolvedValue({
      rows: [{ ...affiliateReferenceRow, manual_lead_protocol: 'ALP-20261217-A1B2C3D4' }],
      rowCount: 1,
    });
    buildClient(1, 'received');
    const received = await POST(makeRequest(
      { 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! },
      { ...basePayload, id: 'evt-manual-lead', event: 'PAYMENT_RECEIVED',
        payment: { ...basePayload.payment, paymentDate: '2026-12-17T21:00:00.000Z' } },
    ));
    expect(received.status).toBe(200);
    entries = mockInsertOutboxEntries.mock.calls[0][1];
    const conversion = entries.find((entry: any) => entry.effect_type === 'affiliate_lead_conversion');
    expect(conversion).toMatchObject({
      idempotency_key: 'asaas:outbox:affiliate:lead:ALP-20261217-A1B2C3D4:converted',
      payload: { protocol: 'ALP-20261217-A1B2C3D4', affiliateCode: 'AL-A1B2C3D4', paymentId: 'pay-1' },
    });
  });

  it('PAYMENT_CONFIRMED não adquire comissão antes da liquidação', async () => {
    buildClient(1, 'received');
    mockQuery.mockResolvedValue({
      rows: [affiliateReferenceRow],
      rowCount: 1,
    });
    const res = await POST(
      makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, basePayload),
    );
    expect(res.status).toBe(200);
    const entries = mockInsertOutboxEntries.mock.calls[0][1];
    expect(entries.some((entry: any) => entry.effect_type === 'affiliate_commission')).toBe(false);
  });

  it('evento de hospedagem enfileira whm_create_account com idempotency_key estável', async () => {
    buildClient(1, 'received');
    const res = await POST(
      makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, hostingPayload),
    );
    expect(res.status).toBe(200);
    const entries = mockInsertOutboxEntries.mock.calls[0][1];
    const whm = entries.find((e: any) => e.effect_type === 'whm_create_account');
    expect(whm).toBeDefined();
    expect(whm.idempotency_key).toBe('asaas:outbox:evt-hosting:whm:exemplo.com.br');
  });

  it('evento repetido (reenvio da Asaas) usa mesma idempotency_key', async () => {
    buildClient(1, 'received');
    await POST(makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, basePayload));
    await POST(makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, basePayload));
    expect(mockInsertOutboxEntries).toHaveBeenCalledTimes(2);
  });

  it('eventos fora de ordem são aceitos e persistidos', async () => {
    const outOfOrderPayload = { ...basePayload, id: 'evt-2', event: 'PAYMENT_CONFIRMED' };
    buildClient(1, 'received');
    const res = await POST(
      makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, outOfOrderPayload),
    );
    expect(res.status).toBe(200);
    expect(mockInsertOutboxEntries).toHaveBeenCalledTimes(1);
  });

  it('pagamento sem correspondência com intenção ainda é persistido (validação financeira no outbox)', async () => {
    const noIntentPayload = {
      ...basePayload,
      id: 'evt-3',
      payment: { ...basePayload.payment, externalReference: 'não-é-uuid' },
      subscription: { ...basePayload.subscription, externalReference: 'não-é-uuid' },
    };
    buildClient(1, 'received');
    const res = await POST(
      makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, noIntentPayload),
    );
    expect(res.status).toBe(200);
    expect(mockInsertOutboxEntries).toHaveBeenCalledTimes(1);
    const entries = mockInsertOutboxEntries.mock.calls[0][1];
    expect(entries.some((e: any) => e.effect_type === 'trial_upgrade_activation')).toBe(false);
  });
});

describe('webhooks/asaas — Transactional Outbox (A-3)', () => {
  it('chave de idempotência estável para efeito externo (whatsapp)', async () => {
    buildClient(1, 'received');
    await POST(
      makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, basePayload),
    );
    const entries = mockInsertOutboxEntries.mock.calls[0][1];
    const whatsApp = entries.find((e: any) => e.effect_type === 'whatsapp_notification');
    expect(whatsApp.idempotency_key).toBe('asaas:outbox:evt-1:whatsapp:confirmado');
  });

  it('nenhuma chave de idempotência duplicada para o mesmo evento', async () => {
    buildClient(1, 'received');
    await POST(
      makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, basePayload),
    );
    const entries = mockInsertOutboxEntries.mock.calls[0][1];
    const keys = entries.map((e: any) => e.idempotency_key);
    expect(keys.length).toBe(new Set(keys).size);
  });

  it('evento continua persistido mesmo sem efeito externo concluído', async () => {
    buildClient(1, 'received');
    const res = await POST(
      makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, basePayload),
    );
    expect(res.status).toBe(200);
    expect(mockWithTransaction).toHaveBeenCalledTimes(1);
  });
});

describe('webhooks/asaas — contrato, segurança e isolamento (18B.2.17.5)', () => {
  it('payload sem event_id → HTTP 400, sem persistência nem outbox', async () => {
    buildClient(1, 'received');
    const res = await POST(
      makeRequest(
        { 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! },
        { ...basePayload, id: undefined },
      ),
    );
    expect(res.status).toBe(400);
    expect(mockInsertOutboxEntries).not.toHaveBeenCalled();
  });

  it('corpo JSON inválido → HTTP 500, sem expor detalhe de parse', async () => {
    const malformed = {
      headers: {
        get: (k: string) =>
          k === 'asaas-access-token' ? process.env.ASAAS_WEBHOOK_TOKEN! : undefined,
      },
      json: async () => {
        throw new Error('Unexpected end of JSON input');
      },
    } as any;
    const res = await POST(malformed);
    expect(res.status).toBe(500);
    const body = JSON.stringify(await res.json());
    expect(body).toContain('Falha ao persistir evento Asaas.');
    expect(body).not.toContain('Unexpected end');
    expect(body).not.toContain(process.env.ASAAS_WEBHOOK_TOKEN);
  });

  it('tipo de evento não suportado é aceito, persistido e não enfileira efeitos', async () => {
    buildClient(1, 'received');
    const unsupported = { ...basePayload, id: 'evt-unsupported', event: 'EVENTO_DESCONHECIDO_XYZ' };
    const res = await POST(
      makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, unsupported),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.received).toBe(true);
    expect(body.duplicate).toBeUndefined();
    expect(body.enqueued).toBe(0);
    expect(mockInsertOutboxEntries).not.toHaveBeenCalled();
  });

  it('resposta de sucesso não expõe token, pagamento nem dados do cliente', async () => {
    buildClient(1, 'received');
    const res = await POST(
      makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, basePayload),
    );
    expect(res.status).toBe(200);
    const body = JSON.stringify(await res.json());
    expect(body).not.toContain(process.env.ASAAS_WEBHOOK_TOKEN);
    expect(body).not.toContain('pay-1');
    expect(body).not.toContain('cliente@exemplo.com.br');
    expect(body).not.toContain('5511999999999');
    expect(body).not.toContain('99.9');
  });

  it('respostas de erro não expõem o token de webhook nem dados do pagamento', async () => {
    const res401 = await POST(
      makeRequest({ 'asaas-access-token': 'token-invalido-que-nao-deve-vazar' }, basePayload),
    );
    expect(res401.status).toBe(401);
    const texto401 = JSON.stringify(await res401.json());
    expect(texto401).not.toContain('token-invalido-que-nao-deve-vazar');
    expect(texto401).not.toContain(process.env.ASAAS_WEBHOOK_TOKEN);

    failingTransaction();
    const res500 = await POST(
      makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, basePayload),
    );
    expect(res500.status).toBe(500);
    const texto500 = JSON.stringify(await res500.json());
    expect(texto500).not.toContain(process.env.ASAAS_WEBHOOK_TOKEN);
    expect(texto500).not.toContain('pay-1');
    expect(texto500).toContain('Falha ao persistir evento Asaas.');
  });

  it('endpoint exige apenas ASAAS_WEBHOOK_TOKEN (não aciona credencial de API do Asaas)', async () => {
    buildClient(1, 'received');
    await POST(
      makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, basePayload),
    );
    expect(mockRequireEnv).toHaveBeenCalledWith('ASAAS_WEBHOOK_TOKEN');
    const nomes = mockRequireEnv.mock.calls.map((c) => String(c[0]));
    expect(nomes).not.toContain('ASAAS_API_KEY');
  });

  it('não executa processamento financeiro direto: apenas valida, persiste e encaminha ao outbox', async () => {
    buildClient(1, 'received');
    const res = await POST(
      makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, basePayload),
    );
    expect(res.status).toBe(200);
    expect(mockWithTransaction).toHaveBeenCalledTimes(1);
    expect(mockInsertOutboxEntries).toHaveBeenCalledTimes(1);
    const corpo = JSON.stringify(await res.json());
    expect(corpo).not.toContain('pay-1');
    expect(corpo).not.toContain('sub-1');
    expect(corpo).toContain('"received":true');
  });

  it('pagamento de VPS/Domínio enfileira infra_order_notification com idempotency_key estável', async () => {
    buildClient(1, 'received');
    const domainPayload = {
      id: 'evt-domain-1',
      event: 'PAYMENT_RECEIVED',
      payment: {
        id: 'pay-dom-1',
        value: 59.9,
        description: 'Registro de Domínio AllLogic - Registro de Domínio .com.br (Anual) - Domínio: lojaexemplo.com.br',
        externalReference: 'domain:dominio-com-br:lojaexemplo.com.br',
        clientEmail: 'cli@lojaexemplo.com.br',
      },
    };
    const res = await POST(makeRequest({ 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! }, domainPayload));
    expect(res.status).toBe(200);
    const entries = mockInsertOutboxEntries.mock.calls[0][1];
    const infra = entries.find((e: any) => e.effect_type === 'infra_order_notification');
    expect(infra).toBeDefined();
    expect(infra.idempotency_key).toBe('asaas:outbox:evt-domain-1:infra:pay-dom-1');
    expect(infra.payload.kind).toBe('dominio');
    expect(infra.payload.domain).toBe('lojaexemplo.com.br');
  });
});
