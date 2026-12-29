import crypto from 'crypto';

import {
  claimPendingOutboxRows,
  markOutboxDone,
  markOutboxFailure,
} from '@/lib/asaas-outbox';
import { agillexCobrancaService } from '@/lib/cobranca';
import { whmService } from '@/lib/whm';
import {
  hostingProvisioningService,
  categorizeProvisioningError,
} from '@/lib/hosting-provisioning';
import { activatePaidTrialUpgrade } from '@/lib/trial-upgrade';
import { optionalEnv, requireEnv } from '@/lib/env';
import type { CobrancaStage } from '@/types';
import {
  registerWorkerShutdown,
  unregisterWorkerShutdown,
} from '@/lib/workers/shutdown-coordinator';
import { startModulesAutomationScheduler } from '@/lib/workers/modules-automation-worker';

/**
 * Trabalhador do Transactional Outbox para efeitos externos de eventos Asaas.
 *
 * Reivindica linhas 'pending' de asaas_webhook_outbox de forma concorrente e
 * segura (FOR UPDATE SKIP LOCKED), executa o efeito externo e marca como
 * 'done' ou 'failed'. Cada efeito possui uma idempotency_key estável, então
 * retentativas não repetem efeitos já concluídos.
 *
 * Efeitos suportados:
 * - whatsapp_notification: notificação da régua de cobrança via Evolution API
 * - whm_create_account: provisionamento de conta cPanel via WHM API v1
 * - trial_upgrade_activation: ativação de upgrade de trial (valida snapshot)
 * - affiliate_commission: créditos e ajustes financeiros v2, com HMAC
 *
 * Regras de integridade:
 * - A gravação do evento financeiro e da linha de outbox ocorre na mesma
 *   transação do webhook; este worker apenas executa efeitos já agendados.
 * - Falha externa não desfaz uma confirmação financeira já persistida: o
 *   evento Asaas permanece como 'processed' independentemente do desfecho do
 *   efeito externo.
 * - Não marca efeitos como concluídos antes da confirmação do resultado:
 *   'done' só é gravado após execução bem-sucedida do efeito.
 * - Quando o serviço externo não oferece idempotency key (Evolution API, WHM),
 *   a idempotência é garantida pela idempotency_key do outbox + status 'done';
 *   o risco residual de exactly-once impossível é documentado.
 *
 * Segue o mesmo ciclo de vida do worker WhatsApp (mutex em memória, handlers
 * SIGTERM/SIGINT, encerramento gracioso com timeout controlado, DATABASE_URL
 * obrigatória explícita) sem acoplar regras financeiras ao worker do WhatsApp.
 */

const DEFAULT_INTERVAL_SECONDS = 15;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 30_000;
const POLL_MS = 100;
const DEFAULT_BATCH_LIMIT = 20;
const PARTNERS_HTTP_TIMEOUT_MS = 10_000;

let intervalId: ReturnType<typeof setInterval> | null = null;
let isRunning = false;
let started = false;

function parseIntervalSeconds(): number {
  const raw = optionalEnv('ASAAS_OUTBOX_INTERVAL_SECONDS');
  const value = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_INTERVAL_SECONDS;
}

function parseShutdownTimeoutMs(): number {
  const raw = optionalEnv('WORKER_SHUTDOWN_TIMEOUT_MS');
  const value = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_SHUTDOWN_TIMEOUT_MS;
}

function parseBatchLimit(): number {
  const raw = optionalEnv('ASAAS_OUTBOX_BATCH_LIMIT');
  const value = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_BATCH_LIMIT;
}

function isWorkerRequired(): boolean {
  return optionalEnv('WORKER_REQUIRED') === 'true' || optionalEnv('NODE_ENV') === 'production';
}

function log(event: unknown): void {
  console.log(JSON.stringify(event));
}

function categorizeError(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = String((error as { code: unknown }).code);
    if (code.startsWith('28') || code.startsWith('42P')) return 'auth';
    if (code.startsWith('57')) return 'database_unavailable';
    return 'database';
  }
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
    return 'external';
  }
  return 'unknown';
}

type OutboxPayload = {
  customerName?: string;
  customerPhone?: string;
  paymentId?: string;
  value?: number | string;
  dueDate?: string;
  description?: string;
  stage?: CobrancaStage;
  domain?: string;
  contactemail?: string;
  planId?: string;
  kind?: 'vps' | 'dominio';
  billingMethod?: string;
  externalReference?: string;
  subscriptionId?: string | null;
  customerId?: string;
  paymentValue?: number | string;
  eventId?: string;
  eventType?: string;
  affiliateCode?: string;
  category?: string;
  amount?: number;
  currency?: string;
  paidAt?: string;
  protocol?: string;
  schemaVersion?: number;
};

async function executeEffect(row: { effect_type: string; payload: OutboxPayload }): Promise<void> {
  const { effect_type, payload } = row;

  switch (effect_type) {
    case 'whatsapp_notification': {
      if (!payload?.paymentId) {
        throw new Error('Identificador do pagamento ausente na notificação de cobrança.');
      }
      const result = await agillexCobrancaService.processNotification({
        customerName: payload?.customerName || 'Cliente',
        customerPhone: payload?.customerPhone || '',
        paymentId: payload?.paymentId,
        value: Number(payload?.value || 0),
        dueDate: payload?.dueDate,
        description: payload?.description || 'Serviço AllLogic',
        stage: payload?.stage || 'confirmado',
      });
      if (result && result.success === false) {
        throw new Error(result.error || 'Falha ao entregar notificação de cobrança via WhatsApp');
      }
      break;
    }

    case 'whm_create_account': {
      const domain = String(payload?.domain || '');
      if (!domain) {
        throw new Error('Domínio não informado para provisionamento WHM.');
      }

      // Idempotência no Hub: se já existe registro ativo para o domínio, não
      // chama o WHM novamente e conclui o efeito.
      const existing = await hostingProvisioningService.getByDomain(domain);
      if (existing && existing.status === 'active') {
        break;
      }
      if (!existing) {
        throw new Error('Registro de hospedagem não encontrado para o domínio.');
      }

      let whmResult;
      try {
        whmResult = await whmService.createAccount({
          domain,
          contactemail: payload?.contactemail || `contato@${domain}`,
          planId: payload?.planId || 'profissional',
        });
      } catch (whmError: unknown) {
        // Falha no WHM: marca o registro como 'failed' (recuperável) e propaga
        // para que o outbox registre a tentativa/retentativa.
        await hostingProvisioningService.markFailed({
          hostingAccountId: existing.id,
          domain,
          errorCategory: categorizeProvisioningError(whmError),
        });
        throw whmError;
      }

      // WHM confirmou a criação: persiste o resultado. Só marca como ativo se o
      // registro ainda não estiver ativo (proteção contra corrida).
      await hostingProvisioningService.markProvisioned({
        hostingAccountId: existing.id,
        domain,
        username: whmResult.username,
        package: whmResult.package,
        serverIp: whmResult.serverIp,
        cpanelUrl: whmResult.cpanelUrl,
      });

      if (!whmResult.alreadyExists && payload?.customerPhone) {
        try {
          const { notificationService } = await import('@/lib/notifications');
          await notificationService.notifyNewHostingOrder({
            customerName: payload?.customerName || 'Cliente AllLogic',
            cpfCnpj: '',
            email: payload?.contactemail || `contato@${domain}`,
            phone: payload.customerPhone,
            domain,
            planName: payload?.planId || whmResult.package || 'Hospedagem AllLogic',
            cycle: 'monthly',
            amount: Number(payload?.value || 0),
            billingMethod: payload?.billingMethod || 'PIX',
            provisioning: whmResult,
          });
        } catch (notifyErr) {
          console.warn('[asaas-outbox-worker] WHM provisionado, mas falhou notificacao WhatsApp:', notifyErr);
        }
      }
      break;
    }

    case 'infra_order_notification': {
      if (process.env.EVOLUTION_API_KEY) {
        try {
          const { notificationService } = await import('@/lib/notifications');
          if (typeof notificationService.notifyNewInfraOrder === 'function') {
            await notificationService.notifyNewInfraOrder({
              kind: payload?.kind === 'dominio' ? 'dominio' : 'vps',
              customerName: payload?.customerName || 'Cliente AllLogic',
              cpfCnpj: '',
              email: payload?.contactemail || 'Não informado',
              phone: payload?.customerPhone || '',
              planName: payload?.planId || payload?.description || 'Infraestrutura AllLogic',
              cycle: payload?.description?.includes('Anual') ? 'yearly' : 'monthly',
              amount: Number(payload?.value || 0),
              billingMethod: payload?.billingMethod || 'PIX',
              domain: payload?.domain,
            });
          }
        } catch (notifyErr) {
          console.warn('[asaas-outbox-worker] Falha ao notificar pedido de infraestrutura:', notifyErr);
        }
      }
      break;
    }

    case 'trial_upgrade_activation': {
      await activatePaidTrialUpgrade({
        externalReference: payload?.externalReference,
        subscriptionId: payload?.subscriptionId || undefined,
        customerId: payload?.customerId,
        paymentValue: Number(payload?.paymentValue || 0),
      });
      break;
    }

    case 'affiliate_lead_conversion': {
      if (payload.schemaVersion !== 1 || !/^ALP-\d{8}-[A-F0-9]{8}$/.test(String(payload.protocol || ''))
        || !/^AL-(?:[A-F0-9]{8}|[0-9]{5})$/.test(String(payload.affiliateCode || ''))
        || !payload.paymentId || !payload.eventId) throw new Error('Payload de conversão de lead manual inválido.');
      const endpoint = requireEnv('ALLLOGIC_PARTNERS_LEAD_CONVERSION_URL');
      const secret = requireEnv('ALLLOGIC_PARTNERS_WEBHOOK_SECRET');
      const url = new URL(endpoint);
      const hostname = url.hostname.toLowerCase();
      if (url.protocol !== 'https:' || !(hostname === 'alllogiconline.com.br' || hostname.endsWith('.alllogiconline.com.br'))
        || !url.pathname.endsWith('/api/affiliate-lead-conversion.php')) throw new Error('Endpoint de conversão de lead Partners inválido.');
      const bodyText = JSON.stringify({ schemaVersion: 1, protocol: payload.protocol,
        reference: 'asaas-payment:' + payload.paymentId, affiliateCode: payload.affiliateCode,
        paidAt: payload.paidAt || null, eventId: payload.eventId });
      const timestamp = Math.floor(Date.now() / 1000).toString();
      const signature = crypto.createHmac('sha256', secret).update(timestamp + '.' + bodyText).digest('hex');
      const response = await fetch(url.toString(), { method: 'POST', headers: {
        'Content-Type': 'application/json', 'X-AllLogic-Timestamp': timestamp, 'X-AllLogic-Signature': signature,
      }, body: bodyText, cache: 'no-store', signal: AbortSignal.timeout(PARTNERS_HTTP_TIMEOUT_MS) });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result || (!result.ok && !result.duplicate))
        throw new Error('Falha ao registrar conversão do lead no Partners (HTTP ' + response.status + ').');
      break;
    }

    case 'affiliate_commission': {
      if (optionalEnv('PARTNERS_FINANCIAL_V2_ENABLED') !== 'true') {
        throw new Error('Partners financial v2 is paused by feature flag.');
      }
      const endpoint = requireEnv('ALLLOGIC_PARTNERS_WEBHOOK_URL');
      const secret = requireEnv('ALLLOGIC_PARTNERS_WEBHOOK_SECRET');
      const url = new URL(endpoint);
      const hostname = url.hostname.toLowerCase();
      const isAllLogicDomain = hostname === 'alllogiconline.com.br'
        || hostname.endsWith('.alllogiconline.com.br');
      if (url.protocol !== 'https:' || !isAllLogicDomain) {
        throw new Error('Endpoint do AllLogic Partners inválido.');
      }

      const bodyText = JSON.stringify(payload ?? {});
      const timestamp = Math.floor(Date.now() / 1000).toString();
      const signature = crypto
        .createHmac('sha256', secret)
        .update(`${timestamp}.${bodyText}`)
        .digest('hex');

      const response = await fetch(url.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-AllLogic-Timestamp': timestamp,
          'X-AllLogic-Signature': signature,
        },
        body: bodyText,
        cache: 'no-store',
        signal: AbortSignal.timeout(PARTNERS_HTTP_TIMEOUT_MS),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result || (!result.ok && !result.duplicate)) {
        throw new Error(`Falha ao registrar comissão no AllLogic Partners (HTTP ${response.status}).`);
      }
      break;
    }

    default:
      break;
  }
}

async function runOnce(executionId: string): Promise<void> {
  if (isRunning) {
    log({
      service: 'asaas-outbox-worker',
      stage: 'tick_skipped',
      executionId,
      motivo: 'execucao_em_andamento',
    });
    return;
  }

  isRunning = true;
  const startMs = Date.now();
  let processed = 0;
  let done = 0;
  let failed = 0;
  let permanent = 0;
  let errors = 0;

  log({
    service: 'asaas-outbox-worker',
    stage: 'inicio',
    executionId,
  });

  try {
    const rows = await claimPendingOutboxRows(parseBatchLimit());
    processed = rows.length;

    for (const row of rows) {
      try {
        await executeEffect(row);
        await markOutboxDone(row.id);
        done += 1;
      } catch (error) {
        const outcome = await markOutboxFailure(row.id, error);
        if (outcome === 'permanent') {
          permanent += 1;
        } else {
          failed += 1;
        }
      }
    }
  } catch (error) {
    errors = 1;
    log({
      service: 'asaas-outbox-worker',
      stage: 'erro',
      executionId,
      errorType: categorizeError(error),
    });
  } finally {
    isRunning = false;
    log({
      service: 'asaas-outbox-worker',
      stage: 'termino',
      executionId,
      eventos_analisados: processed,
      concluidos: done,
      falhas: failed,
      falhas_permanentes: permanent,
      erros: errors,
      duracao_ms: Date.now() - startMs,
    });
  }
}

function tick(): void {
  void runOnce(crypto.randomBytes(8).toString('hex'));
}

function setupShutdownHandlers(): void {
  registerWorkerShutdown('asaas-outbox-worker', () => stopAsaasOutboxScheduler(parseShutdownTimeoutMs()));
}

export function startAsaasOutboxScheduler(): void {
  if (started) return;

  if (!optionalEnv('DATABASE_URL')) {
    started = true;
    if (isWorkerRequired()) {
      throw new Error(
        'DATABASE_URL é obrigatória para o trabalhador do outbox Asaas. Defina-a no ambiente de execução antes de iniciar a aplicação.'
      );
    }
    log({
      service: 'asaas-outbox-worker',
      stage: 'desabilitado',
      motivo: 'DATABASE_URL_nao_definida',
    });
    return;
  }

  const intervalMs = parseIntervalSeconds() * 1000;
  intervalId = setInterval(tick, intervalMs);
  started = true;
  setupShutdownHandlers();
  startModulesAutomationScheduler();

  log({
    service: 'asaas-outbox-worker',
    stage: 'inicializado',
    intervalo_segundos: parseIntervalSeconds(),
  });
}

export async function stopAsaasOutboxScheduler(timeoutMs = parseShutdownTimeoutMs()): Promise<void> {
  if (intervalId !== null) {
    clearInterval(intervalId);
    intervalId = null;
  }

  const deadline = Date.now() + timeoutMs;
  while (isRunning && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }

  started = false;
  unregisterWorkerShutdown('asaas-outbox-worker');
}

export function isAsaasOutboxSchedulerStarted(): boolean {
  return started;
}
