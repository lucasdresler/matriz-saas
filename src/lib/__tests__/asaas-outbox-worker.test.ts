import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/asaas-outbox.ts', () => ({
  claimPendingOutboxRows: vi.fn(),
  markOutboxDone: vi.fn(),
  markOutboxFailure: vi.fn(),
}));
vi.mock('@/lib/cobranca.ts', () => ({
  agillexCobrancaService: { processNotification: vi.fn() },
}));
vi.mock('@/lib/notifications.ts', () => ({
  notificationService: {
    notifyNewHostingOrder: vi.fn().mockResolvedValue(undefined),
    notifyNewInfraOrder: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock('@/lib/whm.ts', () => ({
  whmService: { createAccount: vi.fn() },
}));
vi.mock('@/lib/trial-upgrade.ts', () => ({
  activatePaidTrialUpgrade: vi.fn(),
}));
vi.mock('@/lib/hosting-provisioning.ts', () => ({
  hostingProvisioningService: {
    getByDomain: vi.fn(),
    markProvisioned: vi.fn(),
  },
  categorizeProvisioningError: vi.fn(),
}));

import {
  claimPendingOutboxRows,
  markOutboxDone,
  markOutboxFailure,
} from '@/lib/asaas-outbox';
import { agillexCobrancaService } from '@/lib/cobranca';
import { notificationService } from '@/lib/notifications';
import { whmService } from '@/lib/whm';
import { activatePaidTrialUpgrade } from '@/lib/trial-upgrade';
import {
  startAsaasOutboxScheduler,
  stopAsaasOutboxScheduler,
} from '@/lib/workers/asaas-outbox-worker';
import { hostingProvisioningService, categorizeProvisioningError } from '@/lib/hosting-provisioning';
import crypto from 'node:crypto';

const mockClaim = claimPendingOutboxRows as ReturnType<typeof vi.fn>;
const mockDone = markOutboxDone as ReturnType<typeof vi.fn>;
const mockFailure = markOutboxFailure as ReturnType<typeof vi.fn>;
const mockProcessNotification = agillexCobrancaService.processNotification as ReturnType<typeof vi.fn>;
const mockCreateAccount = whmService.createAccount as ReturnType<typeof vi.fn>;
const mockActivate = activatePaidTrialUpgrade as ReturnType<typeof vi.fn>;
const mockGetByDomain = hostingProvisioningService.getByDomain as ReturnType<typeof vi.fn>;
const mockMarkProvisioned = hostingProvisioningService.markProvisioned as ReturnType<typeof vi.fn>;
const mockCategorize = categorizeProvisioningError as ReturnType<typeof vi.fn>;
let logSpy: ReturnType<typeof vi.spyOn>;

const DATABASE_URL = 'postgresql://test:test@localhost:5432/test';

function loggedEvents(): any[] {
  return logSpy.mock.calls.map((args: unknown[]) => {
    try {
      return JSON.parse(String(args[0]));
    } catch {
      return String(args[0]);
    }
  });
}

function lastLogged(): any {
  const events = loggedEvents();
  return events[events.length - 1];
}

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await new Promise<void>((resolve) => queueMicrotask(() => resolve()));
  }
}

function tickOnce(): void {
  vi.advanceTimersByTime(1000);
}

const pendingRow = {
  id: 'o-1',
  asaas_event_id: 'evt-1',
  effect_type: 'whatsapp_notification',
  idempotency_key: 'asaas:outbox:evt-1:whatsapp:confirmado',
  payload: { stage: 'confirmado', paymentId: 'pay-1', customerPhone: '5511999999999' },
  status: 'pending',
  attempts: 0,
  max_attempts: 5,
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.restoreAllMocks();
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  mockClaim.mockReset();
  mockDone.mockResolvedValue(undefined);
  mockFailure.mockResolvedValue('retry');
  mockProcessNotification.mockResolvedValue(undefined);
  mockCreateAccount.mockResolvedValue({ success: true });
  mockActivate.mockResolvedValue(true);
  mockGetByDomain.mockResolvedValue({
    id: 'host_1',
    organization_id: 'org_1',
    asaas_subscription_id: 'sub_1',
    domain: 'exemplo.com.br',
    username: null,
    package: null,
    server_ip: null,
    cpanel_url: null,
    status: 'pending',
    last_error: null,
    created_at: new Date(),
    updated_at: new Date(),
  });
  mockMarkProvisioned.mockResolvedValue({
    id: 'host_1',
    organization_id: 'org_1',
    asaas_subscription_id: 'sub_1',
    domain: 'exemplo.com.br',
    username: 'user1',
    package: 'top_profissional',
    server_ip: '1.2.3.4',
    cpanel_url: 'https://host:2083',
    status: 'active',
    last_error: null,
    created_at: new Date(),
    updated_at: new Date(),
  });
  mockCategorize.mockImplementation(() => 'external');
  process.env.DATABASE_URL = DATABASE_URL;
  process.env.ASAAS_OUTBOX_INTERVAL_SECONDS = '1';
  delete process.env.WORKER_REQUIRED;
});

afterEach(async () => {
  vi.useRealTimers();
  await stopAsaasOutboxScheduler().catch(() => {});
  delete process.env.DATABASE_URL;
  delete process.env.ASAAS_OUTBOX_INTERVAL_SECONDS;
  delete process.env.WORKER_REQUIRED;
  delete process.env.ALLLOGIC_PARTNERS_WEBHOOK_URL;
  delete process.env.ALLLOGIC_PARTNERS_WEBHOOK_SECRET;
  delete process.env.ALLLOGIC_PARTNERS_LEAD_CONVERSION_URL;
  delete process.env.PARTNERS_FINANCIAL_V2_ENABLED;
  vi.unstubAllGlobals();
});

describe('asaas-outbox-worker', () => {
  it('executa periodicamente e processa linhas de outbox pendentes', async () => {
    mockClaim.mockResolvedValue([pendingRow]);
    mockProcessNotification.mockResolvedValue(undefined);

    startAsaasOutboxScheduler();
    tickOnce();
    await flush();

    expect(mockClaim).toHaveBeenCalledTimes(1);
    expect(mockProcessNotification).toHaveBeenCalledWith(
      expect.objectContaining({ stage: 'confirmado' }),
    );
    expect(mockDone).toHaveBeenCalledWith('o-1');

    const term = lastLogged();
    expect(term.stage).toBe('termino');
    expect(term.concluidos).toBe(1);
    expect(term.eventos_analisados).toBe(1);
  });

  it('não processa nada quando não há linhas pendentes', async () => {
    mockClaim.mockResolvedValue([]);

    startAsaasOutboxScheduler();
    tickOnce();
    await flush();

    expect(mockClaim).toHaveBeenCalledTimes(1);
    expect(mockDone).not.toHaveBeenCalled();
    const term = lastLogged();
    expect(term.eventos_analisados).toBe(0);
    expect(term.concluidos).toBe(0);
  });

  it('processa efeito whm_create_account', async () => {
    const whmRow = { ...pendingRow, id: 'o-2', effect_type: 'whm_create_account', payload: { domain: 'exemplo.com.br', contactemail: 'contato@exemplo.com.br', planId: 'profissional' } };
    mockClaim.mockResolvedValue([whmRow]);

    startAsaasOutboxScheduler();
    tickOnce();
    await flush();

    expect(mockCreateAccount).toHaveBeenCalledWith(
      expect.objectContaining({ domain: 'exemplo.com.br' }),
    );
    expect(mockDone).toHaveBeenCalledWith('o-2');
  });

  it('processa efeito trial_upgrade_activation', async () => {
    const trialRow = {
      ...pendingRow,
      id: 'o-3',
      effect_type: 'trial_upgrade_activation',
      payload: { externalReference: '11111111-1111-1111-1111-111111111111', paymentValue: 99.90 },
    };
    mockClaim.mockResolvedValue([trialRow]);

    startAsaasOutboxScheduler();
    tickOnce();
    await flush();

    expect(mockActivate).toHaveBeenCalledWith(
      expect.objectContaining({ paymentValue: 99.90 }),
    );
    expect(mockDone).toHaveBeenCalledWith('o-3');
  });

  it('envia efeito affiliate_commission com assinatura HMAC para o receptor institucional', async () => {
    process.env.PARTNERS_FINANCIAL_V2_ENABLED = 'true';
    const secret = 'partners-worker-test-secret';
    process.env.ALLLOGIC_PARTNERS_WEBHOOK_URL = 'https://partners-homologacao.alllogiconline.com.br/api/affiliate-event.php';
    process.env.ALLLOGIC_PARTNERS_WEBHOOK_SECRET = secret;
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ ok: true, recorded: true }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ));
    vi.stubGlobal('fetch', fetchMock);

    const affiliateRow = {
      ...pendingRow,
      id: 'o-affiliate-1',
      effect_type: 'affiliate_commission',
      payload: {
        eventId: 'evt-partner-1',
        eventType: 'PAYMENT_CONFIRMED',
        paymentId: 'pay-partner-1',
        subscriptionId: 'sub-partner-1',
        affiliateCode: 'AL-A1B2C3D4',
        planId: 'agenda_pro',
        category: 'saas',
        amount: 100,
        currency: 'BRL',
        paidAt: '2026-12-16T12:00:00.000Z',
      },
    };
    mockClaim.mockResolvedValue([affiliateRow]);

    startAsaasOutboxScheduler();
    tickOnce();
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('https://partners-homologacao.alllogiconline.com.br/api/affiliate-event.php');
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(options.signal.aborted).toBe(false);
    const timestamp = options.headers['X-AllLogic-Timestamp'];
    const expectedSignature = crypto
      .createHmac('sha256', secret)
      .update(`${timestamp}.${options.body}`)
      .digest('hex');
    expect(options.headers['X-AllLogic-Signature']).toBe(expectedSignature);
    expect(mockDone).toHaveBeenCalledWith('o-affiliate-1');
  });

  it('envia conversão de lead manual após pagamento liquidado com HMAC e referência idempotente', async () => {
    const secret = 'partners-lead-conversion-test-secret';
    process.env.ALLLOGIC_PARTNERS_LEAD_CONVERSION_URL = 'https://alllogiconline.com.br/api/affiliate-lead-conversion.php';
    process.env.ALLLOGIC_PARTNERS_WEBHOOK_SECRET = secret;
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ ok: true, protocol: 'ALP-20261217-A1B2C3D4', status: 'converted' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ));
    vi.stubGlobal('fetch', fetchMock);
    mockClaim.mockResolvedValue([{
      ...pendingRow,
      id: 'o-lead-conversion-1',
      effect_type: 'affiliate_lead_conversion',
      payload: {
        schemaVersion: 1,
        protocol: 'ALP-20261217-A1B2C3D4',
        paymentId: 'pay-lead-123',
        subscriptionId: 'sub-lead-123',
        affiliateCode: 'AL-A1B2C3D4',
        paidAt: '2026-12-17T21:00:00.000Z',
        eventId: 'evt-lead-123',
      },
    }]);
    startAsaasOutboxScheduler();
    tickOnce();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('https://alllogiconline.com.br/api/affiliate-lead-conversion.php');
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(options.signal.aborted).toBe(false);
    expect(JSON.parse(options.body)).toEqual({
      schemaVersion: 1,
      protocol: 'ALP-20261217-A1B2C3D4',
      reference: 'asaas-payment:pay-lead-123',
      affiliateCode: 'AL-A1B2C3D4',
      paidAt: '2026-12-17T21:00:00.000Z',
      eventId: 'evt-lead-123',
    });
    const timestamp = options.headers['X-AllLogic-Timestamp'];
    expect(options.headers['X-AllLogic-Signature']).toBe(
      crypto.createHmac('sha256', secret).update(timestamp + '.' + options.body).digest('hex'),
    );
    expect(mockDone).toHaveBeenCalledWith('o-lead-conversion-1');
  });

  it('encaminha reembolso cumulativo v2 com HMAC sem alterar o payload', async () => {
    process.env.PARTNERS_FINANCIAL_V2_ENABLED = 'true';
    const secret = 'partners-worker-test-secret';
    process.env.ALLLOGIC_PARTNERS_WEBHOOK_URL = 'https://partners-homologacao.alllogiconline.com.br/api/affiliate-event.php';
    process.env.ALLLOGIC_PARTNERS_WEBHOOK_SECRET = secret;
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ ok: true, recorded: true }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ));
    vi.stubGlobal('fetch', fetchMock);
    const refundPayload = {
      schemaVersion: 2,
      eventId: 'evt-refund-worker',
      eventType: 'PAYMENT_PARTIALLY_REFUNDED',
      paymentId: 'pay-refund-worker',
      currency: 'BRL',
      refundEvidence: 'present',
      cumulativeRefundedAmount: 20,
    };
    mockClaim.mockResolvedValue([{
      ...pendingRow, id: 'o-refund-worker', effect_type: 'affiliate_commission', payload: refundPayload,
    }]);
    startAsaasOutboxScheduler();
    tickOnce();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, options] = fetchMock.mock.calls[0];
    expect(JSON.parse(options.body)).toEqual(refundPayload);
    const timestamp = options.headers['X-AllLogic-Timestamp'];
    expect(options.headers['X-AllLogic-Signature']).toBe(
      crypto.createHmac('sha256', secret).update(`${timestamp}.${options.body}`).digest('hex'),
    );
    expect(mockDone).toHaveBeenCalledWith('o-refund-worker');
  });

  it('mantém efeitos Partners pendentes enquanto a flag financeira estiver desligada', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    mockClaim.mockResolvedValue([{
      ...pendingRow, id: 'o-partners-paused', effect_type: 'affiliate_commission',
      payload: { schemaVersion: 2, eventType: 'PAYMENT_PARTIALLY_REFUNDED' },
    }]);
    startAsaasOutboxScheduler();
    tickOnce();
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockFailure).toHaveBeenCalledWith('o-partners-paused', expect.any(Error));
    expect(mockDone).not.toHaveBeenCalledWith('o-partners-paused');
  });

  it("encaminha evento de chargeback v2 pelo canal HMAC institucional", async () => {
    process.env.PARTNERS_FINANCIAL_V2_ENABLED = "true";
    const secret = "partners-worker-chargeback-secret";
    process.env.ALLLOGIC_PARTNERS_WEBHOOK_URL = "https://partners-homologacao.alllogiconline.com.br/api/affiliate-event.php";
    process.env.ALLLOGIC_PARTNERS_WEBHOOK_SECRET = secret;
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const cbPayload = {
      schemaVersion: 2, eventId: "evt-cb-worker", eventType: "PAYMENT_CHARGEBACK_REQUESTED",
      paymentId: "pay-cb-worker", chargebackId: "cb-worker", chargebackState: "opened",
      chargebackAmount: 25, currency: "BRL",
    };
    mockClaim.mockResolvedValue([{
      ...pendingRow, id: "o-cb-worker", effect_type: "affiliate_commission", payload: cbPayload,
    }]);
    startAsaasOutboxScheduler();
    tickOnce();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, options] = fetchMock.mock.calls[0];
    expect(JSON.parse(options.body)).toEqual(cbPayload);
    expect(options.headers["X-AllLogic-Signature"]).toBe(
      crypto.createHmac("sha256", secret).update(`${options.headers["X-AllLogic-Timestamp"]}.${options.body}`).digest("hex"),
    );
    expect(mockDone).toHaveBeenCalledWith("o-cb-worker");
  });

  it('rejeita host externo que apenas imita o domínio institucional', async () => {
    process.env.ALLLOGIC_PARTNERS_WEBHOOK_URL = 'https://alllogiconline.com.br.evil.example/api/affiliate-event.php';
    process.env.ALLLOGIC_PARTNERS_WEBHOOK_SECRET = 'partners-worker-test-secret';
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    mockClaim.mockResolvedValue([{
      ...pendingRow,
      id: 'o-affiliate-invalid-host',
      effect_type: 'affiliate_commission',
      payload: { eventId: 'evt-invalid-host', paymentId: 'pay-invalid-host' },
    }]);

    startAsaasOutboxScheduler();
    tickOnce();
    await flush();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockFailure).toHaveBeenCalled();
    expect(mockDone).not.toHaveBeenCalledWith('o-affiliate-invalid-host');
  });

  it('efeito com falha temporária é marcado para retry (não done)', async () => {
    mockClaim.mockResolvedValue([pendingRow]);
    mockProcessNotification.mockRejectedValue(new Error('connect ECONNREFUSED'));
    mockFailure.mockResolvedValue('retry');

    startAsaasOutboxScheduler();
    tickOnce();
    await flush();

    expect(mockFailure).toHaveBeenCalled();
    expect(mockDone).not.toHaveBeenCalled();
    const term = lastLogged();
    expect(term.falhas).toBe(1);
    expect(term.concluidos).toBe(0);
  });

  it('whatsapp_notification com { success: false } dispara retry em vez de marcar done', async () => {
    mockClaim.mockResolvedValue([pendingRow]);
    mockProcessNotification.mockResolvedValue({ success: false, error: 'Evolution HTTP 503' });
    mockFailure.mockResolvedValue('retry');

    startAsaasOutboxScheduler();
    tickOnce();
    await flush();

    expect(mockFailure).toHaveBeenCalled();
    expect(mockDone).not.toHaveBeenCalled();
  });

  it('efeito com falha permanente é identificado como falhas_permanentes', async () => {
    mockClaim.mockResolvedValue([pendingRow]);
    mockProcessNotification.mockRejectedValue(new Error('falha definitiva'));
    mockFailure.mockResolvedValue('permanent');

    startAsaasOutboxScheduler();
    tickOnce();
    await flush();

    const term = lastLogged();
    expect(term.falhas_permanentes).toBe(1);
    expect(term.concluidos).toBe(0);
  });

  it('não marca efeito como concluído antes da confirmação de sucesso (done só após sucesso)', async () => {
    mockClaim.mockResolvedValue([pendingRow]);
    mockProcessNotification.mockRejectedValue(new Error('erro'));
    mockFailure.mockResolvedValue('retry');

    startAsaasOutboxScheduler();
    tickOnce();
    await flush();

    expect(mockDone).not.toHaveBeenCalled();
  });

  it('não inicia sobreposição quando uma execução já está em andamento (mutex)', async () => {
    let resolveFirst: () => void;
    const first = new Promise<void>((resolve) => { resolveFirst = resolve; });
    mockClaim.mockImplementation(() => first);

    startAsaasOutboxScheduler();
    tickOnce();
    await flush();
    expect(mockClaim).toHaveBeenCalledTimes(1);

    tickOnce();
    await flush();
    expect(mockClaim).toHaveBeenCalledTimes(1);

    const skipped = loggedEvents().filter((e) => e.stage === 'tick_skipped');
    expect(skipped.length).toBe(1);
    expect(skipped[0].motivo).toBe('execucao_em_andamento');

    resolveFirst!();
    await first;
  });

  it('não interrompe o agendamento após falha', async () => {
    mockClaim.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    mockClaim.mockResolvedValue([]);

    startAsaasOutboxScheduler();
    tickOnce();
    await flush();
    expect(mockClaim).toHaveBeenCalledTimes(1);

    const errorLog = loggedEvents().find((e) => e.stage === 'erro');
    expect(errorLog).toBeDefined();
    expect(errorLog.errorType).toBe('external_unavailable');

    tickOnce();
    await flush();
    expect(mockClaim).toHaveBeenCalledTimes(2);
  });

  it('permite reinicialização: stop seguido de novo start', async () => {
    mockClaim.mockResolvedValue([]);

    startAsaasOutboxScheduler();
    tickOnce();
    await flush();
    expect(mockClaim).toHaveBeenCalledTimes(1);

    await stopAsaasOutboxScheduler();
    tickOnce();
    await flush();
    expect(mockClaim).toHaveBeenCalledTimes(1);

    startAsaasOutboxScheduler();
    tickOnce();
    await flush();
    expect(mockClaim).toHaveBeenCalledTimes(2);
  });

  it('não dispara execuções quando DATABASE_URL não está definida', async () => {
    delete process.env.DATABASE_URL;
    mockClaim.mockResolvedValue([]);

    startAsaasOutboxScheduler();
    vi.advanceTimersByTime(600_000);
    await flush();
    expect(mockClaim).not.toHaveBeenCalled();
    expect(loggedEvents().some((e) => e.stage === 'desabilitado')).toBe(true);
  });

  it('falha explicitamente quando DATABASE_URL ausente e WORKER_REQUIRED (produção)', async () => {
    delete process.env.DATABASE_URL;
    process.env.WORKER_REQUIRED = 'true';
    mockClaim.mockResolvedValue([]);

    expect(() => startAsaasOutboxScheduler()).toThrow(/DATABASE_URL é obrigatória/);
    expect(mockClaim).not.toHaveBeenCalled();
  });

  it('logs não contêm credenciais nem dados pessoais', async () => {
    mockClaim.mockResolvedValue([]);

    startAsaasOutboxScheduler();
    tickOnce();
    await flush();

    const all = JSON.stringify(loggedEvents());
    expect(all).not.toContain('DATABASE_URL');
    expect(all).not.toContain('ASAAS_OUTBOX_INTERVAL_SECONDS');
    expect(all).not.toContain('senha');
    expect(all).not.toContain('secret');
    expect(all).not.toContain('token');
    expect(loggedEvents().some((e) => e.executionId && e.stage === 'inicio')).toBe(true);
    expect(loggedEvents().some((e) => e.executionId && e.stage === 'termino')).toBe(true);
  });

  it('processa efeito infra_order_notification para VPS/Domínio', async () => {
    const infraRow = {
      ...pendingRow,
      id: 'o-infra-1',
      effect_type: 'infra_order_notification',
      payload: {
        kind: 'dominio',
        planId: 'dominio-com-br',
        domain: 'lojaexemplo.com.br',
        customerName: 'Cliente Loja',
        customerPhone: '5511999999999',
        contactemail: 'cli@lojaexemplo.com.br',
        value: 59.9,
        description: 'Registro de Domínio AllLogic (Anual)',
        billingMethod: 'PIX',
      },
    };
    mockClaim.mockResolvedValue([infraRow]);

    startAsaasOutboxScheduler();
    tickOnce();
    await flush();

    expect(notificationService.notifyNewInfraOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'dominio',
        domain: 'lojaexemplo.com.br',
      })
    );
    expect(mockDone).toHaveBeenCalledWith('o-infra-1');
  });
});
