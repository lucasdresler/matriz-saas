import { normalizeAsaasFinancialEvent } from '@/lib/asaas-financial-normalizer';

export type AffiliateChargebackPayload = {
  schemaVersion: 2;
  eventId: string;
  eventType: string;
  paymentId: string;
  chargebackId: string;
  chargebackState: 'opened' | 'debit_pending' | 'won_pending_reversal' | 'released' | 'debited';
  chargebackAmount: number;
  currency: 'BRL';
};

export function buildAffiliateChargebackPayload(input: unknown): AffiliateChargebackPayload | null {
  const facts = normalizeAsaasFinancialEvent(input);
  if (!facts || !facts.chargebackId || !facts.chargebackAmountCents ||
      facts.currency !== 'BRL' || !facts.chargebackState ||
      !['opened', 'debit_pending', 'won_pending_reversal', 'released', 'debited'].includes(facts.chargebackState)) {
    return null;
  }
  if (!['PAYMENT_CHARGEBACK_REQUESTED', 'PAYMENT_CHARGEBACK_DISPUTE',
    'PAYMENT_AWAITING_CHARGEBACK_REVERSAL', 'PAYMENT_RECEIVED'].includes(facts.eventType)) return null;
  const state = facts.chargebackState;
  if (state !== 'opened' && state !== 'debit_pending' && state !== 'won_pending_reversal' && state !== 'released' && state !== 'debited') return null;
  return {
    schemaVersion: 2,
    eventId: facts.eventId,
    eventType: facts.eventType,
    paymentId: facts.paymentId,
    chargebackId: facts.chargebackId,
    chargebackState: state,
    chargebackAmount: facts.chargebackAmountCents / 100,
    currency: 'BRL',
  };
}
