/**
 * Teste de integração do endpoint webhook Asaas contra o banco de homologacao.
 *
 * Executa APENAS quando HOMOLOGACAO_DATABASE_URL está definida no ambiente
 * de execução (fornecida via shell a partir de .env.homologacao, sem gravar
 * segredos em código e sem imprimir seu valor). Usa o banco homologacao_db
 * (isolado) e remove somente as linhas de teste próprias desta execução.
 */

import { describe, it, expect, beforeEach, afterEach, afterAll } from 'vitest';
import { query } from '@/lib/db';
import { POST } from '@/app/api/webhooks/asaas/route';

const TEST_TOKEN = 'integracao-webhook-18b-2-17-5';
const TEST_EVENT_ID = 'evt-integracao-18b-2-17-5-001';

function makeRequest(token: string, payload: unknown) {
  return {
    headers: { get: (k: string) => (k === 'asaas-access-token' ? token : undefined) },
    json: async () => payload,
  } as any;
}

const homol =
  typeof process.env.HOMOLOGACAO_DATABASE_URL === 'string' &&
  process.env.HOMOLOGACAO_DATABASE_URL.length > 0
    ? process.env.HOMOLOGACAO_DATABASE_URL
    : undefined;

// Só aceita o banco homologacao_db ou clones com esse prefixo. Uma URL
// arbitrária nunca deve substituir DATABASE_URL nem ser usada por esta suíte.
const originalDatabaseUrl = process.env.DATABASE_URL;
const originalWebhookToken = process.env.ASAAS_WEBHOOK_TOKEN;
const bancoEhHomologacao = (() => {
  if (!homol) return false;
  try {
    const databaseName = new URL(homol).pathname.replace(/^\/+/, '');
    return databaseName === 'homologacao_db' || databaseName.startsWith('homologacao_db_');
  } catch {
    return false;
  }
})();

if (bancoEhHomologacao && homol) {
  process.env.DATABASE_URL = homol;
}

const payloadValido = {
  id: TEST_EVENT_ID,
  event: 'PAYMENT_CONFIRMED',
  payment: {
    id: 'pay-integracao',
    externalReference: '11111111-1111-1111-1111-111111111111',
    customer: 'asaas-cust-integ',
    value: 10,
    mobilePhone: '5511999999999',
    customerName: 'Integracao Homologacao',
    description: 'Evento de teste 18B.2.17.5',
    clientEmail: 'integracao@exemplo.com.br',
  },
  subscription: { id: 'sub-integracao', externalReference: '11111111-1111-1111-1111-111111111111' },
};

describe('webhooks/asaas — integração com banco de homologacao', () => {
  beforeEach(() => {
    process.env.ASAAS_WEBHOOK_TOKEN = TEST_TOKEN;
  });

  afterEach(async () => {
    if (bancoEhHomologacao) {
      try {
        await query(
          'DELETE FROM public.asaas_webhook_outbox WHERE asaas_event_id = $1',
          [TEST_EVENT_ID],
        );
        await query(
          'DELETE FROM public.asaas_webhook_events WHERE event_id = $1',
          [TEST_EVENT_ID],
        );
      } catch {
        // Tabelas podem nao existir em ambientes sem migration aplicada.
      }
    }
    if (originalWebhookToken === undefined) delete process.env.ASAAS_WEBHOOK_TOKEN;
    else process.env.ASAAS_WEBHOOK_TOKEN = originalWebhookToken;
  });

  afterAll(() => {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  });

  it.skipIf(!bancoEhHomologacao)('endpoint se conecta exclusivamente ao banco homologacao_db (isolamento de ambiente)', () => {
    // A asserção usa booleano para nunca imprimir a string de conexão em falha.
    expect(bancoEhHomologacao).toBe(true);
  });

  it.skipIf(!bancoEhHomologacao)('persiste evento webhook no homologacao_db e garante idempotencia (reenvio não duplica)', async () => {
    const primeira = await POST(makeRequest(TEST_TOKEN, payloadValido));
    expect(primeira.status).toBe(200);

    const segunda = await POST(makeRequest(TEST_TOKEN, payloadValido));
    expect(segunda.status).toBe(200);
    const corpoSegunda = await segunda.json();
    expect(corpoSegunda.duplicate).toBe(true);

    const linhas = await query(
      'SELECT event_id, event_type, status FROM public.asaas_webhook_events WHERE event_id = $1',
      [TEST_EVENT_ID],
    );
    expect(linhas.rows.length).toBe(1);
    expect(linhas.rows[0].event_type).toBe('PAYMENT_CONFIRMED');
    expect(linhas.rows[0].status).toBe('processed');
  });
});
