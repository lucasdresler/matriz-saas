import { normalizeAsaasFinancialEvent, type AsaasFinancialFacts } from '@/lib/asaas-financial-normalizer';

export interface RefundSnapshotEvidence {
  paymentId: string;
  currency: string;
  originalAmountCents: number;
  snapshotHash: string;
}

export interface AffiliateRefundOutboxEntry {
  asaas_event_id: string;
  effect_type: 'affiliate_commission';
  idempotency_key: string;
  payload: {
    schemaVersion: 2;
    eventId: string;
    eventType: 'PAYMENT_PARTIALLY_REFUNDED' | 'PAYMENT_REFUNDED';
    paymentId: string;
    currency: 'BRL';
    refundEvidence: 'present';
    cumulativeRefundedAmount: number;
  };
}

export type RefundOutboxResult =
  | { ok: true; entry: AffiliateRefundOutboxEntry; facts: AsaasFinancialFacts }
  | { ok: false; reason: string };

/**
 * Cria o efeito de reembolso somente com evidência cumulativa DONE e snapshot
 * imutável correspondente. A função não acessa banco nem realiza I/O.
 */
export function buildAffiliateRefundOutboxEntry(
  payload: unknown,
  snapshot: RefundSnapshotEvidence | null
): RefundOutboxResult {
  const facts = normalizeAsaasFinancialEvent(payload);
  if (!facts || !['PAYMENT_PARTIALLY_REFUNDED', 'PAYMENT_REFUNDED'].includes(facts.eventType)) {
    return { ok: false, reason: 'unsupported_or_invalid_event' };
  }
  if (facts.refundEvidence !== 'present' || facts.cumulativeRefundedAmountCents === null) {
    return { ok: false, reason: 'refund_evidence_missing' };
  }
  if (facts.currency !== 'BRL' || facts.originalAmountCents === null || !snapshot) {
    return { ok: false, reason: 'snapshot_or_currency_missing' };
  }
  if (
    snapshot.paymentId !== facts.paymentId ||
    snapshot.currency.toUpperCase() !== 'BRL' ||
    snapshot.originalAmountCents !== facts.originalAmountCents ||
    !/^[a-f0-9]{64}$/i.test(snapshot.snapshotHash)
  ) {
    return { ok: false, reason: 'snapshot_mismatch' };
  }
  if (facts.cumulativeRefundedAmountCents <= 0 || facts.cumulativeRefundedAmountCents > facts.originalAmountCents) {
    return { ok: false, reason: 'refund_amount_out_of_bounds' };
  }
  if (
    (facts.eventType === 'PAYMENT_REFUNDED' && facts.cumulativeRefundedAmountCents !== facts.originalAmountCents) ||
    (facts.eventType === 'PAYMENT_PARTIALLY_REFUNDED' && facts.cumulativeRefundedAmountCents >= facts.originalAmountCents)
  ) {
    return { ok: false, reason: 'event_type_amount_mismatch' };
  }

  const cents = facts.cumulativeRefundedAmountCents;
  return {
    ok: true,
    facts,
    entry: {
      asaas_event_id: facts.eventId,
      effect_type: 'affiliate_commission',
      idempotency_key: `asaas:outbox:affiliate:payment:${facts.paymentId}:refund:${cents}`,
      payload: {
        schemaVersion: 2,
        eventId: facts.eventId,
        eventType: facts.eventType as 'PAYMENT_PARTIALLY_REFUNDED' | 'PAYMENT_REFUNDED',
        paymentId: facts.paymentId,
        currency: 'BRL',
        refundEvidence: 'present',
        cumulativeRefundedAmount: cents / 100,
      },
    },
  };
}
