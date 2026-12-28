import { NextResponse } from 'next/server';
import { query, withTransaction } from '@/lib/db';
import { requireEnv } from '@/lib/env';
import { insertOutboxEntries } from '@/lib/asaas-outbox';
import { secureAsaasTokenCompare } from '@/lib/asaas-security';
import { SAAS_PLANS } from '@/types/pricing';
import { parseHostingAffiliateExternalReference } from '@/lib/affiliate-referral';
import { buildAffiliateInstallmentSnapshot, type AffiliateInstallmentSnapshot } from '@/lib/affiliate-installment-snapshot';
import type { AffiliatePricingSnapshot } from '@/lib/affiliate-referral';
import type { CobrancaStage } from '@/types';
import { buildAffiliateRefundOutboxEntry } from '@/lib/asaas-partners-refunds';
import { buildAffiliateChargebackPayload } from '@/lib/asaas-partners-chargebacks';

// Interruptor deliberado: mantém efeitos Partners em espera até homologação ponta a ponta.
// Eventos financeiros são persistidos no webhook para recuperação posterior.
const partnersFinancialV2Enabled = () => process.env.PARTNERS_FINANCIAL_V2_ENABLED === 'true';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type AsaasWebhookPayment = {
  id?: string;
  subscription?: string;
  customer?: string;
  value?: number | string;
  currency?: string;
  clientPaymentDate?: string;
  paymentDate?: string;
  confirmedDate?: string;
  externalReference?: string;
  mobilePhone?: string;
  phone?: string;
  customerName?: string;
  clientName?: string;
  clientEmail?: string;
  dueDate?: string;
  description?: string;
  billingType?: string;
  refunds?: Array<{ value?: number | string; status?: string }>;
  chargeback?: { id?: string; value?: number | string; status?: string; disputeStatus?: string };
};

type AffiliateAttribution = {
  affiliateCode: string;
  planId: string;
  category: 'saas' | 'hosting' | 'website' | 'custom';
  billingCycle: 'monthly' | 'yearly' | 'one_time';
  snapshot: AffiliatePricingSnapshot;
  snapshotHash: string;
  manualLeadProtocol: string | null;
};

async function resolveAffiliateAttribution(
  payment: AsaasWebhookPayment | undefined,
  externalReference: string | undefined
): Promise<AffiliateAttribution | null> {
  const paymentId = typeof payment?.id === 'string' ? payment.id : null;
  const subscriptionId = typeof payment?.subscription === 'string' ? payment.subscription : null;

  if (paymentId || subscriptionId) {
    const mapped = await query(
      `SELECT affiliate_code, plan_id, category, billing_cycle, pricing_snapshot, snapshot_hash, snapshot_version, manual_lead_protocol
       FROM public.affiliate_payment_refs
       WHERE ($1::varchar IS NOT NULL AND asaas_payment_id = $1)
          OR ($2::varchar IS NOT NULL AND asaas_subscription_id = $2)
       ORDER BY created_at DESC
       LIMIT 1;`,
      [paymentId, subscriptionId]
    );
    const row = mapped.rows[0];
    if (row && row.snapshot_version === 1 && row.pricing_snapshot && row.snapshot_hash && /^AL-(?:[A-F0-9]{8}|[0-9]{5})$/.test(String(row.affiliate_code))) {
      return {
        affiliateCode: String(row.affiliate_code),
        planId: String(row.plan_id),
        category: row.category,
        billingCycle: row.billing_cycle,
        snapshot: typeof row.pricing_snapshot === 'string' ? JSON.parse(row.pricing_snapshot) : row.pricing_snapshot,
        snapshotHash: String(row.snapshot_hash).trim(),
        manualLeadProtocol: typeof row.manual_lead_protocol === 'string' ? row.manual_lead_protocol : null,
      };
    }
  }

  // Referências legadas/textuais sem snapshot econômico imutável não geram comissão.
  // O afiliado e o plano precisam vir da referência persistida no checkout.

  return null;
}
/**
 * Garante as tabelas de idempotência do webhook Asaas e o Transactional Outbox.
 * As tabelas são criadas de forma versionada por migration SQL
 * (supabase/migrations/20261120_asaas_outbox_recovery.sql). Este bloco mantém
 * guardas IF NOT EXISTS / ADD COLUMN IF NOT EXISTS para ambientes onde a
 * migration ainda não foi aplicada, falhando fechado quando não é possível
 * garantir a persistência de idempotência.
 */
async function ensureTables(): Promise<void> {
  await query(`
    CREATE TABLE IF NOT EXISTS public.asaas_webhook_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      event_id VARCHAR(255) NOT NULL UNIQUE,
      event_type VARCHAR(100) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'received',
      processing_attempt INT NOT NULL DEFAULT 0,
      processed_at TIMESTAMP WITH TIME ZONE,
      claimed_at TIMESTAMP WITH TIME ZONE,
      last_error TEXT,
      last_error_at TIMESTAMP WITH TIME ZONE,
      payload JSONB
    );
    CREATE INDEX IF NOT EXISTS idx_asaas_webhook_events_event_id
      ON public.asaas_webhook_events(event_id);
    CREATE INDEX IF NOT EXISTS idx_asaas_webhook_events_status
      ON public.asaas_webhook_events(status)
      WHERE status IN ('received', 'failed');
  `);
  await query(`ALTER TABLE public.asaas_webhook_events
    ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'received';`);
  await query(`ALTER TABLE public.asaas_webhook_events
    ADD COLUMN IF NOT EXISTS processing_attempt INT NOT NULL DEFAULT 0;`);
  await query(`ALTER TABLE public.asaas_webhook_events
    ADD COLUMN IF NOT EXISTS processed_at TIMESTAMP WITH TIME ZONE;`);
  await query(`ALTER TABLE public.asaas_webhook_events
    ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMP WITH TIME ZONE;`);
  await query(`ALTER TABLE public.asaas_webhook_events
    ADD COLUMN IF NOT EXISTS last_error TEXT;`);
  await query(`ALTER TABLE public.asaas_webhook_events
    ADD COLUMN IF NOT EXISTS last_error_at TIMESTAMP WITH TIME ZONE;`);

  await query(`
    CREATE TABLE IF NOT EXISTS public.asaas_webhook_outbox (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      asaas_event_id VARCHAR(255) NOT NULL,
      effect_type VARCHAR(100) NOT NULL,
      idempotency_key VARCHAR(255) NOT NULL UNIQUE,
      payload JSONB NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      attempts INT NOT NULL DEFAULT 0,
      max_attempts INT NOT NULL DEFAULT 5,
      last_error TEXT,
      last_error_at TIMESTAMP WITH TIME ZONE,
      claimed_at TIMESTAMP WITH TIME ZONE,
      created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT timezone('utc'::text, now()),
      processed_at TIMESTAMP WITH TIME ZONE,
      CONSTRAINT fk_asaas_webhook_outbox_event
        FOREIGN KEY (asaas_event_id) REFERENCES public.asaas_webhook_events(event_id)
    );
    CREATE INDEX IF NOT EXISTS idx_asaas_webhook_outbox_pending
      ON public.asaas_webhook_outbox(status, created_at) WHERE status = 'pending';
    CREATE INDEX IF NOT EXISTS idx_asaas_webhook_outbox_event
      ON public.asaas_webhook_outbox(asaas_event_id);
    CREATE INDEX IF NOT EXISTS idx_asaas_webhook_outbox_processing_claimed
      ON public.asaas_webhook_outbox(status, claimed_at) WHERE status = 'processing';
  `);
}

/**
 * Constrói os efeitos externos a serem agendados no Transactional Outbox para
 * um evento Asaas. Cada efeito possui uma idempotency_key estável, derivada do
 * id do evento Asaas + tipo de efeito + identificador do efeito (stage/domain),
 * de modo que reenvio do mesmo evento não duplica efeitos.
 *
 * Não confia apenas no payload recebido para determinar o valor ou o plano:
 * a validação financeira (valor contra snapshot da intenção) ocorre em
 * activatePaidTrialUpgrade, executada pelo worker de outbox.
 */
function buildOutboxEntries(input: {
  event: string | undefined;
  payment: AsaasWebhookPayment | undefined;
  eventId: string;
  externalReference: string | undefined;
  isTrialUpgrade: boolean;
  affiliateAttribution?: AffiliateAttribution | null;
  installmentSnapshot?: AffiliateInstallmentSnapshot | null;
  manualLeadProtocol?: string | null;
}): { asaas_event_id: string; effect_type: string; idempotency_key: string; payload: Record<string, unknown> }[] {
  const { event, payment, eventId, externalReference, isTrialUpgrade, affiliateAttribution, installmentSnapshot, manualLeadProtocol } = input;
  const customerPhone = payment?.mobilePhone || payment?.phone || '';
  const customerName = payment?.customerName || payment?.clientName || 'Cliente';

  const notificationPayload = (stage: CobrancaStage) => ({
    customerName,
    customerPhone,
    paymentId: payment?.id,
    value: payment?.value || 0,
    dueDate: payment?.dueDate,
    description: payment?.description || 'Serviço AllLogic',
    stage,
  });

  const entries: { asaas_event_id: string; effect_type: string; idempotency_key: string; payload: Record<string, unknown> }[] = [];

  const add = (effect_type: string, idempotency_key: string, payload: Record<string, unknown>) => {
    entries.push({ asaas_event_id: eventId, effect_type, idempotency_key, payload });
  };

  switch (event) {
    case 'PAYMENT_CREATED':
    case 'PAYMENT_DUEDATE_WARNING': {
      const stage = event === 'PAYMENT_CREATED' ? 'preventivo' : 'vencimento';
      if (customerPhone && payment?.id) {
        add('whatsapp_notification', `asaas:outbox:${eventId}:whatsapp:${stage}`, notificationPayload(stage));
      }
      break;
    }

    case 'PAYMENT_CONFIRMED':
    case 'PAYMENT_RECEIVED': {
      if (isTrialUpgrade && externalReference) {
        add(
          'trial_upgrade_activation',
          `asaas:outbox:${eventId}:trial-upgrade`,
          { externalReference, subscriptionId: payment?.subscription, customerId: payment?.customer, paymentValue: payment?.value }
        );
      }

      // Conversão de lead manual somente após liquidação efetiva.
      if (event === 'PAYMENT_RECEIVED' && manualLeadProtocol && payment?.id && affiliateAttribution) {
        add('affiliate_lead_conversion',
          'asaas:outbox:affiliate:lead:' + manualLeadProtocol + ':converted',
          { schemaVersion: 1, protocol: manualLeadProtocol, paymentId: payment.id,
            subscriptionId: payment.subscription || null, affiliateCode: affiliateAttribution.affiliateCode,
            paidAt: payment.clientPaymentDate || payment.paymentDate || payment.confirmedDate || null, eventId });
      }

      // PAYMENT_CONFIRMED significa pagamento efetuado, mas ainda sem saldo disponível.
      // A comissão só nasce em PAYMENT_RECEIVED (valor liquidado/disponível).
      if (partnersFinancialV2Enabled() && event === 'PAYMENT_RECEIVED' && affiliateAttribution && installmentSnapshot && payment?.id) {
        add(
          'affiliate_commission',
          `asaas:outbox:affiliate:payment:${payment.id}:commission:v2`,
          {
            schemaVersion: 2,
            eventId,
            eventType: event,
            paymentId: installmentSnapshot.paymentId,
            subscriptionId: installmentSnapshot.subscriptionId,
            affiliateCode: installmentSnapshot.affiliateCode,
            planId: installmentSnapshot.planId,
            category: installmentSnapshot.category,
            billingCycle: installmentSnapshot.billingCycle,
            originalAmount: installmentSnapshot.originalAmountCents / 100,
            eligibleAmount: installmentSnapshot.eligibleAmountCents / 100,
            commissionRateBps: installmentSnapshot.commissionRateBps,
            amount: installmentSnapshot.eligibleAmountCents / 100,
            currency: installmentSnapshot.currency,
            paidAt: installmentSnapshot.paidAt,
            pricingSnapshotHash: installmentSnapshot.sourceSnapshotHash,
            installmentSnapshotHash: installmentSnapshot.snapshotHash,
          }
        );
      }

      if (customerPhone && payment?.id) {
        add('whatsapp_notification', `asaas:outbox:${eventId}:whatsapp:confirmado`, notificationPayload('confirmado'));
      }

      if (payment?.description && payment.description.includes('Hospedagem AllLogic')) {
        const domainMatch = payment.description.match(/Domínio:\s*([a-zA-Z0-9.-]+)/);
        const domain = domainMatch ? domainMatch[1].trim() : '';
        if (domain) {
          let resolvedPlanId = 'profissional';
          if (typeof externalReference === 'string' && externalReference.startsWith('hosting:')) {
            const parts = externalReference.split(':');
            const candidatePlanId = parts[1];
            if (
              candidatePlanId &&
              Object.prototype.hasOwnProperty.call(SAAS_PLANS, candidatePlanId) &&
              SAAS_PLANS[candidatePlanId].module === 'hospedagem'
            ) {
              resolvedPlanId = candidatePlanId;
            }
          }
          add(
            'whm_create_account',
            `asaas:outbox:${eventId}:whm:${domain}`,
            {
              domain,
              contactemail: payment.clientEmail || `contato@${domain}`,
              planId: resolvedPlanId,
              asaasReference: payment?.id,
              subscriptionId: payment?.subscription,
              customerName,
              customerPhone,
              value: payment?.value || 0,
              billingMethod: payment?.billingType || 'PIX',
            }
          );
        }
      }

      if (
        (typeof externalReference === 'string' && (externalReference.startsWith('vps:') || externalReference.startsWith('domain:')))
        || (payment?.description && (payment.description.includes('Servidor VPS AllLogic') || payment.description.includes('Registro de Domínio AllLogic')))
      ) {
        const refParts = typeof externalReference === 'string' ? externalReference.split(':') : [];
        const kind = refParts[0] === 'domain' || payment?.description?.includes('Registro de Domínio AllLogic') ? 'dominio' : 'vps';
        const refPlanId = refParts[1] || '';
        const refDomain = refParts[2] && refParts[2] !== 'gerenciado' ? refParts[2] : undefined;
        add(
          'infra_order_notification',
          `asaas:outbox:${eventId}:infra:${payment?.id || eventId}`,
          {
            kind,
            planId: refPlanId,
            domain: refDomain,
            customerName,
            customerPhone,
            contactemail: payment?.clientEmail || '',
            value: payment?.value || 0,
            description: payment?.description || 'Infraestrutura AllLogic',
            billingMethod: payment?.billingType || 'PIX',
          }
        );
      }
      break;
    }

    case 'PAYMENT_OVERDUE': {
      if (customerPhone && payment?.id) {
        add('whatsapp_notification', `asaas:outbox:${eventId}:whatsapp:recuperacao`, notificationPayload('recuperacao'));
      }
      break;
    }

    case 'PAYMENT_PARTIALLY_REFUNDED':
    case 'PAYMENT_REFUNDED': {
      // O evento é normalizado e associado ao snapshot imutável na transação do webhook.
      // Só é enfileirado quando o interruptor financeiro estiver explicitamente habilitado.
      break;
    }

    case 'SUBSCRIPTION_CANCELED':
    default:
      break;
  }

  return entries;
}

export async function POST(request: Request) {
  try {
    // --- P2 / A-4: ASAAS_WEBHOOK_TOKEN é OBRIGATÓRIO para todos os eventos ---
    const webhookToken = requireEnv('ASAAS_WEBHOOK_TOKEN');
    const headerToken = request.headers.get('asaas-access-token');

    if (!headerToken || !secureAsaasTokenCompare(headerToken, webhookToken)) {
      console.warn('[Asaas Webhook] Tentativa de acesso com token inválido ou ausente.');
      return NextResponse.json({ error: 'Acesso não autorizado' }, { status: 401 });
    }

    const payload = await request.json();
    const { event, payment, subscription } = payload;
    const eventId = payload?.id;
    const externalReference = payment?.externalReference || subscription?.externalReference;
    const isTrialUpgrade = typeof externalReference === 'string'
      && UUID_REGEX.test(externalReference);
    const affiliateAttribution = ['PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED'].includes(event)
      ? await resolveAffiliateAttribution(payment, externalReference)
      : null;

    await ensureTables();

    if (!eventId) {
      return NextResponse.json({ error: 'Evento sem identificador.' }, { status: 400 });
    }

    // --- A-1: Separar persistência e processamento ---
    // 1. Autenticado (acima).
    // 2. Evento validado (id presente).
    // 3. Evento persistido com identificador único (event_id UNIQUE).
    // 4. Persistência confirmada (commit da transação, abaixo).
    // 5. Resposta HTTP 200 (após confirmação de persistência).
    // 6. Processamento de regras de negócio em segundo plano (Transactional Outbox).
    //
    // Nenhuma chamada HTTP externa é executada dentro da transação PostgreSQL.
    // O evento é marcado como 'processed' e os efeitos são enfileirados no
    // outbox na mesma transação. A resposta 200 é dada somente após o commit.
    const result = await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO public.asaas_webhook_events (event_id, event_type, status, payload)
         VALUES ($1, $2, 'received', $3)
         ON CONFLICT (event_id) DO NOTHING;`,
        [eventId, event ?? 'unknown', JSON.stringify(payload ?? {})]
      );

      const claimed = await client.query(
        `UPDATE public.asaas_webhook_events
         SET status = 'processing', processing_attempt = processing_attempt + 1,
             claimed_at = timezone('utc'::text, now())
         WHERE event_id = $1 AND status = 'received'
         RETURNING id;`,
        [eventId]
      );

      if (claimed.rowCount === 0) {
        const current = await client.query(
          `SELECT status FROM public.asaas_webhook_events WHERE event_id = $1;`,
          [eventId]
        );
        return { duplicate: true, status: current.rows[0]?.status ?? 'unknown', enqueued: 0 };
      }

      let installmentSnapshot: AffiliateInstallmentSnapshot | null = null;
      if (event === 'PAYMENT_RECEIVED' && affiliateAttribution && payment?.id) {
        const paymentAmount = Number(payment.value);
        const paidAt = payment.clientPaymentDate || payment.paymentDate || payment.confirmedDate || '';
        const derived = buildAffiliateInstallmentSnapshot({
          paymentId: payment.id,
          subscriptionId: payment.subscription || null,
          paymentAmount,
          currency: payment.currency || 'BRL',
          paidAt,
          attribution: {
            affiliateCode: affiliateAttribution.affiliateCode,
            planId: affiliateAttribution.planId,
            category: affiliateAttribution.category,
            billingCycle: affiliateAttribution.billingCycle,
            snapshot: affiliateAttribution.snapshot,
            snapshotHash: affiliateAttribution.snapshotHash,
          },
        });
        if (derived.eligible) {
          const snap = derived.snapshot;
          const persisted = await client.query(
            `INSERT INTO public.affiliate_payment_installment_snapshots
              (asaas_payment_id, asaas_subscription_id, asaas_event_id, affiliate_code,
               plan_id, category, billing_cycle, currency, original_amount, eligible_amount,
               payment_amount, commission_rate_bps, source_snapshot_hash, snapshot_version,
               snapshot_hash, pricing_snapshot, paid_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,1,$14,$15::jsonb,$16)
             ON CONFLICT (asaas_payment_id) DO NOTHING
             RETURNING snapshot_hash;`,
            [snap.paymentId, snap.subscriptionId, eventId, snap.affiliateCode, snap.planId,
             snap.category, snap.billingCycle, snap.currency, snap.originalAmountCents / 100,
             snap.eligibleAmountCents / 100, snap.paymentAmountCents / 100, snap.commissionRateBps,
             snap.sourceSnapshotHash, snap.snapshotHash, JSON.stringify(snap), snap.paidAt]
          );
          if (persisted.rowCount === 1) {
            installmentSnapshot = snap;
          } else {
            const existing = await client.query(
              `SELECT snapshot_hash FROM public.affiliate_payment_installment_snapshots WHERE asaas_payment_id = $1;`,
              [snap.paymentId]
            );
            if (String(existing.rows[0]?.snapshot_hash || '').trim() === snap.snapshotHash) {
              installmentSnapshot = snap;
            } else {
              throw new Error('Conflito de snapshot imutável para pagamento Partners.');
            }
          }
        }
      }

      const entries = buildOutboxEntries({
        event, payment, eventId, externalReference, isTrialUpgrade, affiliateAttribution, installmentSnapshot,
        manualLeadProtocol: affiliateAttribution?.manualLeadProtocol || null,
      });

      // Reembolsos: somar exclusivamente refunds DONE e exigir snapshot imutável.
      if (partnersFinancialV2Enabled() && (event === 'PAYMENT_PARTIALLY_REFUNDED' || event === 'PAYMENT_REFUNDED')) {
        const paymentId = typeof payment?.id === 'string' ? payment.id : '';
        const snapshotResult = await client.query(
          `SELECT asaas_payment_id, currency, original_amount, snapshot_hash
           FROM public.affiliate_payment_installment_snapshots
           WHERE asaas_payment_id = $1 LIMIT 1;`,
          [paymentId]
        );
        const row = snapshotResult.rows[0];
        const built = buildAffiliateRefundOutboxEntry(payload, row ? {
          paymentId: String(row.asaas_payment_id),
          currency: String(row.currency),
          originalAmountCents: Math.round(Number(row.original_amount) * 100),
          snapshotHash: String(row.snapshot_hash),
        } : null);
        if (!built.ok) {
          throw new Error(`Reembolso Partners bloqueado: ${built.reason}.`);
        }
        entries.push(built.entry);
      }
      // Chargeback é um fluxo separado de refund: reserva, débito confirmado ou liberação.
      if (partnersFinancialV2Enabled() && (
        event === 'PAYMENT_CHARGEBACK_REQUESTED' ||
        event === 'PAYMENT_CHARGEBACK_DISPUTE' ||
        event === 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL' ||
        (event === 'PAYMENT_RECEIVED' && payment?.chargeback)
      )) {
        const chargeback = buildAffiliateChargebackPayload(payload);
        if (!chargeback) {
          throw new Error('Chargeback Partners sem evidência/identidade suficiente; exige conciliação manual.');
        }
        // PAYMENT_RECEIVED com objeto chargeback representa confirmação da recuperação,
        // não um novo crédito de comissão.
        if (event === 'PAYMENT_RECEIVED' && payment?.chargeback) {
          // Esse evento confirma recuperação de chargeback, não um novo recebimento.
          // Evita reexecutar comissão, provisionamento ou notificações de pagamento.
          entries.length = 0;
        }
        entries.push({
          asaas_event_id: eventId,
          effect_type: 'affiliate_commission',
          idempotency_key: `asaas:outbox:affiliate:payment:${chargeback.paymentId}:chargeback:${chargeback.chargebackId}:${chargeback.chargebackState}:${chargeback.eventId}`,
          payload: chargeback,
        });
      }

      if (entries.length > 0) {
        await insertOutboxEntries(client, entries);
      }

      await client.query(
        `UPDATE public.asaas_webhook_events
         SET status = 'processed', processed_at = timezone('utc'::text, now())
         WHERE event_id = $1;`,
        [eventId]
      );

      return { duplicate: false, status: 'processed', enqueued: entries.length };
    });

    if (result.duplicate) {
      console.log(`[Asaas Webhook] Evento já recebido/processado: ${eventId} (status: ${result.status})`);
      return NextResponse.json({ received: true, duplicate: true, status: result.status }, { status: 200 });
    }

    // Persistência confirmada (commit já ocorreu). Resposta 200 ao Asaas.
    // Os efeitos externos são processados em segundo plano pelo worker de outbox.
    return NextResponse.json({ received: true, enqueued: result.enqueued }, { status: 200 });
  } catch (error: unknown) {
    if ((error as Error).message?.includes('Variável de ambiente obrigatória não definida: ASAAS_WEBHOOK_TOKEN')) {
      console.error('[Asaas Webhook] ASAAS_WEBHOOK_TOKEN não configurada. Webhook recusado.');
      return NextResponse.json({ error: 'Webhook não configurado no servidor.' }, { status: 503 });
    }
    console.error('[Asaas Webhook] Erro ao persistir evento:', error);
    return NextResponse.json(
      { error: 'Falha ao persistir evento Asaas.' },
      { status: 500 }
    );
  }
}
