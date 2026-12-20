/**
 * Validação integrada ponta a ponta (ETAPA 21) contra:
 * - Evolution API de homologação HTTPS: https://evolution-homologacao.alllogiconline.com.br
 * - Banco isolado de homologação: homologacao_db
 *
 * Executa exclusivamente quando HOMOLOGACAO_E2E=1, HOMOLOGACAO_DATABASE_URL
 * e HOMOL_EVOLUTION_API_KEY estão presentes no ambiente de execução.
 * Não vincula telefone real nem envia mensagens externas.
 */
import crypto from 'crypto';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

const runLiveHomol =
  process.env.HOMOLOGACAO_E2E === '1' &&
  typeof process.env.HOMOLOGACAO_DATABASE_URL === 'string' &&
  process.env.HOMOLOGACAO_DATABASE_URL.includes('homologacao_db') &&
  typeof process.env.HOMOL_EVOLUTION_API_KEY === 'string' &&
  process.env.HOMOL_EVOLUTION_API_KEY.length >= 16;

const EVOLUTION_BASE = 'https://evolution-homologacao.alllogiconline.com.br';
const INSTANCE_NAME = 'agillex-homologacao';
const TEST_ASAAS_EVENT_ID = 'evt-etapa21-e2e-outbox-001';
const TEST_OUTBOX_KEY = 'asaas:outbox:evt-etapa21-e2e-outbox-001:whatsapp:confirmado';
const TEST_WA_EVENT_ID = 'evt-etapa21-wa-recovery-001';
const TEST_ORG_ID = '22222222-2222-4222-8222-222222222222';
const TEST_WA_INSTANCE = 'agillex-homologacao-e2e-temp';

describe.runIf(runLiveHomol)('ETAPA 21 — Integração E2E Agillex Hub x Evolution Homologação HTTPS x PostgreSQL', () => {
  beforeAll(() => {
    process.env.DATABASE_URL = process.env.HOMOLOGACAO_DATABASE_URL!;
    process.env.EVOLUTION_API_KEY = process.env.HOMOL_EVOLUTION_API_KEY!;
    process.env.EVOLUTION_API_URL = EVOLUTION_BASE;
    process.env.EVOLUTION_INSTANCE_NAME = INSTANCE_NAME;
  });

  afterAll(async () => {
    try {
      const { query } = await import('@/lib/db');
      await query('DELETE FROM public.asaas_webhook_outbox WHERE idempotency_key = $1', [TEST_OUTBOX_KEY]);
      await query('DELETE FROM public.asaas_webhook_events WHERE event_id = $1', [TEST_ASAAS_EVENT_ID]);
      await query('DELETE FROM public.whatsapp_webhook_events WHERE event_id = $1', [TEST_WA_EVENT_ID]);
      await query('DELETE FROM public.evolution_api_instances WHERE instance_name = $1', [TEST_WA_INSTANCE]);
      await query('DELETE FROM public.organizations WHERE id = $1', [TEST_ORG_ID]);
    } catch {
      // Ignora caso pool nao esteja inicializado
    }
  });

  it('consulta instâncias e connectionState de agillex-homologacao via HTTPS autenticado', async () => {
    const apiKey = process.env.HOMOL_EVOLUTION_API_KEY!;
    const listRes = await fetch(`${EVOLUTION_BASE}/instance/fetchInstances`, {
      headers: { apikey: apiKey },
      signal: AbortSignal.timeout(10000),
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as Array<{ name?: string; instanceName?: string; connectionStatus?: string }>;
    const found = listBody.find((i) => (i.name || i.instanceName) === INSTANCE_NAME);
    expect(found).toBeDefined();
    expect(found?.connectionStatus).toBe('close');

    const stateRes = await fetch(`${EVOLUTION_BASE}/instance/connectionState/${INSTANCE_NAME}`, {
      headers: { apikey: apiKey },
      signal: AbortSignal.timeout(10000),
    });
    expect(stateRes.status).toBe(200);
    const stateBody = (await stateRes.json()) as { instance?: { instanceName?: string; state?: string } };
    expect(stateBody.instance?.instanceName).toBe(INSTANCE_NAME);
    expect(stateBody.instance?.state).toBe('close');
  });

  it('persiste e recupera configuração de instância em homologacao_db e autentica webhook WhatsApp', async () => {
    const { query } = await import('@/lib/db');
    const { POST } = await import('@/app/api/webhooks/whatsapp/route');

    const salt = crypto.randomBytes(16).toString('hex');
    const webhookSecret = 'whsec-etapa21-temp-validation';
    const storedHash = `${salt}:${crypto.scryptSync(webhookSecret, salt, 64).toString('hex')}`;

    await query(
      `INSERT INTO public.organizations (id, name, slug, category, plan)
       VALUES ($1, 'Org E2E Etapa 21', 'org-e2e-etapa21', 'tecnologia', 'pro')
       ON CONFLICT (id) DO NOTHING`,
      [TEST_ORG_ID]
    );
    await query(
      `INSERT INTO public.evolution_api_instances (organization_id, instance_name, webhook_key_hash, active)
       VALUES ($1, $2, $3, true)
       ON CONFLICT (instance_name) DO UPDATE SET webhook_key_hash = EXCLUDED.webhook_key_hash, active = true, revoked_at = NULL`,
      [TEST_ORG_ID, TEST_WA_INSTANCE, storedHash]
    );

    const persisted = await query(
      `SELECT organization_id, instance_name, active FROM public.evolution_api_instances WHERE instance_name = $1`,
      [TEST_WA_INSTANCE]
    );
    expect(persisted.rows[0]?.organization_id).toBe(TEST_ORG_ID);
    expect(persisted.rows[0]?.active).toBe(true);

    const badReq = {
      headers: { get: (k: string) => (k === 'x-api-key' ? 'chave-errada-etapa21' : null) },
      json: async () => ({ phone: '5500000000000', message: 'ping' }),
    } as any;
    const badRes = await POST(badReq);
    expect(badRes.status).toBe(401);
  });

  it('falha com segurança (retorna false) quando apikey é inválida (401) ou instância está desconectada (500)', async () => {
    const savedKey = process.env.HOMOL_EVOLUTION_API_KEY!;
    try {
      process.env.EVOLUTION_API_URL = EVOLUTION_BASE;
      process.env.EVOLUTION_INSTANCE_NAME = INSTANCE_NAME;

      // 1. Falha de autenticacao real (401 na Evolution HTTPS)
      process.env.EVOLUTION_API_KEY = 'chave-invalida-etapa21-teste';
      const { NotificationService } = await import('@/lib/notifications');
      const svcBad = new NotificationService();
      const res401 = await svcBad.sendWhatsAppText('5500000000000', '[ETAPA 21] Teste 401');
      expect(res401).toBe(false);

      // 2. Chave valida + instancia desconectada (close) -> erro 500 Evolution, zero envio real
      vi.resetModules();
      process.env.EVOLUTION_API_KEY = savedKey;
      const { NotificationService: NotificationServiceValid } = await import('@/lib/notifications');
      const svcOk = new NotificationServiceValid();
      const resDisconnected = await svcOk.sendWhatsAppText('5500000000000', '[ETAPA 21] Teste close');
      expect(resDisconnected).toBe(false);

      // 3. AgillexCobrancaService retorna { success: false } sem simular sucesso
      const { AgillexCobrancaService } = await import('@/lib/cobranca');
      const cobranca = new AgillexCobrancaService();
      const cobRes = await cobranca.processNotification({
        customerName: 'Homologacao Etapa 21',
        customerPhone: '5500000000000',
        paymentId: 'pay-etapa21-test',
        value: 49.9,
        description: 'Teste Etapa 21',
        stage: 'confirmado',
      });
      expect(cobRes.success).toBe(false);
    } finally {
      vi.resetModules();
      process.env.EVOLUTION_API_KEY = savedKey;
    }
  });

  it('outbox real em homologacao_db registra falha da Evolution HTTPS para retry e falha permanente sem marcar como done', async () => {
    const { query } = await import('@/lib/db');
    const { insertOutboxEntries, claimPendingOutboxRows, markOutboxFailure } = await import('@/lib/asaas-outbox');
    const { AgillexCobrancaService } = await import('@/lib/cobranca');

    await query(
      `INSERT INTO public.asaas_webhook_events (event_id, event_type, status, processing_attempt, payload)
       VALUES ($1, 'PAYMENT_CONFIRMED', 'processed', 1, '{}'::jsonb)
       ON CONFLICT (event_id) DO NOTHING`,
      [TEST_ASAAS_EVENT_ID]
    );

    await insertOutboxEntries({ query }, [
      {
        asaas_event_id: TEST_ASAAS_EVENT_ID,
        effect_type: 'whatsapp_notification',
        idempotency_key: TEST_OUTBOX_KEY,
        payload: {
          customerName: 'Teste Outbox Etapa 21',
          customerPhone: '5500000000000',
          paymentId: 'pay-etapa21-outbox',
          value: 10,
          description: 'Teste Outbox',
          stage: 'confirmado',
        },
      },
    ]);
    await query('UPDATE public.asaas_webhook_outbox SET max_attempts = 2 WHERE idempotency_key = $1', [TEST_OUTBOX_KEY]);

    const cobranca = new AgillexCobrancaService();

    // Tentativa 1: claim -> execucao real contra Evolution HTTPS -> falha -> volta para 'pending' (retry)
    const claim1 = await claimPendingOutboxRows(10);
    const row1 = claim1.find((r) => r.idempotency_key === TEST_OUTBOX_KEY);
    expect(row1).toBeDefined();
    expect(row1?.attempts).toBe(1);

    const exec1 = await cobranca.processNotification(row1!.payload);
    expect(exec1.success).toBe(false);

    const outcome1 = await markOutboxFailure(
      row1!.id,
      new Error('Falha ao entregar notificação de cobrança via WhatsApp'),
      row1!.max_attempts
    );
    expect(outcome1).toBe('retry');

    const checkRetry = await query(
      'SELECT status, attempts, last_error, processed_at FROM public.asaas_webhook_outbox WHERE id = $1',
      [row1!.id]
    );
    expect(checkRetry.rows[0].status).toBe('pending');
    expect(Number(checkRetry.rows[0].attempts)).toBe(1);
    expect(checkRetry.rows[0].last_error).toBe('external');
    expect(checkRetry.rows[0].processed_at).toBeNull();

    // Tentativa 2: atinge max_attempts=2 -> move para 'failed' permanente, nunca 'done'
    const claim2 = await claimPendingOutboxRows(10);
    const row2 = claim2.find((r) => r.idempotency_key === TEST_OUTBOX_KEY);
    expect(row2).toBeDefined();
    expect(row2?.attempts).toBe(2);

    const exec2 = await cobranca.processNotification(row2!.payload);
    expect(exec2.success).toBe(false);

    const outcome2 = await markOutboxFailure(
      row2!.id,
      new Error('Falha ao entregar notificação de cobrança via WhatsApp'),
      row2!.max_attempts
    );
    expect(outcome2).toBe('permanent');

    const checkFailed = await query(
      'SELECT status, attempts, last_error, processed_at FROM public.asaas_webhook_outbox WHERE id = $1',
      [row2!.id]
    );
    expect(checkFailed.rows[0].status).toBe('failed');
    expect(Number(checkFailed.rows[0].attempts)).toBe(2);
    expect(checkFailed.rows[0].processed_at).toBeNull();
  });

  it('recupera evento whatsapp_webhook_events abandonado em processing no banco homologacao_db', async () => {
    const { query } = await import('@/lib/db');
    const { recoverAbandonedWebhookEvents } = await import('@/lib/whatsapp-webhook-recovery');

    await query(
      `INSERT INTO public.whatsapp_webhook_events
         (event_id, instance_name, event_type, status, processing_attempt, claimed_at, payload)
       VALUES
         ($1, $2, 'messages.upsert', 'processing', 1, timezone('utc'::text, now()) - interval '20 minutes', '{}'::jsonb)`,
      [TEST_WA_EVENT_ID, INSTANCE_NAME]
    );

    const rec = await recoverAbandonedWebhookEvents();
    const match = rec.recovered.find((e) => e.event_id === TEST_WA_EVENT_ID);
    expect(match).toBeDefined();

    const check = await query(
      'SELECT status, claimed_at FROM public.whatsapp_webhook_events WHERE event_id = $1',
      [TEST_WA_EVENT_ID]
    );
    expect(check.rows[0].status).toBe('received');
    expect(check.rows[0].claimed_at).toBeNull();
  });
});
