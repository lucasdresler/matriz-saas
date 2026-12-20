import { createHash } from 'node:crypto';
import { hashAffiliatePricingSnapshot, type AffiliatePricingSnapshot } from '@/lib/affiliate-referral';

export interface AffiliateInstallmentInput {
  paymentId: string;
  subscriptionId: string | null;
  paymentAmount: number;
  currency: string;
  paidAt: string;
  attribution: {
    affiliateCode: string;
    planId: string;
    category: AffiliatePricingSnapshot['category'];
    billingCycle: AffiliatePricingSnapshot['billingCycle'];
    snapshot: AffiliatePricingSnapshot;
    snapshotHash: string;
  };
}

export interface AffiliateInstallmentSnapshot {
  schemaVersion: 1;
  paymentId: string;
  subscriptionId: string | null;
  affiliateCode: string;
  planId: string;
  category: AffiliatePricingSnapshot['category'];
  billingCycle: AffiliatePricingSnapshot['billingCycle'];
  currency: 'BRL';
  originalAmountCents: number;
  eligibleAmountCents: number;
  commissionRateBps: number;
  paymentAmountCents: number;
  paidAt: string;
  sourceSnapshotHash: string;
  snapshotHash: string;
}

export type AffiliateInstallmentResult =
  | { eligible: true; snapshot: AffiliateInstallmentSnapshot }
  | { eligible: false; reason: 'missing_payment_id' | 'invalid_payment_amount' | 'currency_mismatch' | 'invalid_paid_at' | 'invalid_source_snapshot' | 'amount_does_not_match_contract' };

/**
 * Deriva um snapshot imutável por cobrança a partir do snapshot contratual.
 *
 * Regra conservadora v1: só permite comissão automática quando o valor
 * liquidado da cobrança coincide exatamente com o valor original contratado.
 * Parcelas de plano anual, descontos ou pacotes mistos exigem rateio explícito
 * versionado; não se presume elegibilidade proporcional.
 */
export function buildAffiliateInstallmentSnapshot(
  input: AffiliateInstallmentInput
): AffiliateInstallmentResult {
  if (!input.paymentId.trim()) return { eligible: false, reason: 'missing_payment_id' };

  const paymentAmountCents = Math.round(input.paymentAmount * 100);
  if (!Number.isSafeInteger(paymentAmountCents) || paymentAmountCents <= 0) {
    return { eligible: false, reason: 'invalid_payment_amount' };
  }
  if (input.currency.toUpperCase() !== 'BRL' || input.attribution.snapshot.currency !== 'BRL') {
    return { eligible: false, reason: 'currency_mismatch' };
  }
  if (!Number.isFinite(Date.parse(input.paidAt))) {
    return { eligible: false, reason: 'invalid_paid_at' };
  }

  const source = input.attribution.snapshot;
  if (
    source.schemaVersion !== 1 ||
    source.planId !== input.attribution.planId ||
    source.category !== input.attribution.category ||
    source.billingCycle !== input.attribution.billingCycle ||
    !Number.isSafeInteger(source.originalAmountCents) ||
    !Number.isSafeInteger(source.eligibleAmountCents) ||
    source.originalAmountCents <= 0 ||
    source.eligibleAmountCents <= 0 ||
    source.eligibleAmountCents > source.originalAmountCents ||
    !Number.isSafeInteger(source.commissionRateBps) ||
    source.commissionRateBps < 0 ||
    !/^[a-f0-9]{64}$/i.test(input.attribution.snapshotHash) ||
    hashAffiliatePricingSnapshot(source) !== input.attribution.snapshotHash.toLowerCase()
  ) {
    return { eligible: false, reason: 'invalid_source_snapshot' };
  }

  if (paymentAmountCents !== source.originalAmountCents) {
    return { eligible: false, reason: 'amount_does_not_match_contract' };
  }

  const body = {
    schemaVersion: 1 as const,
    paymentId: input.paymentId,
    subscriptionId: input.subscriptionId,
    affiliateCode: input.attribution.affiliateCode,
    planId: input.attribution.planId,
    category: input.attribution.category,
    billingCycle: input.attribution.billingCycle,
    currency: 'BRL' as const,
    originalAmountCents: source.originalAmountCents,
    eligibleAmountCents: source.eligibleAmountCents,
    commissionRateBps: source.commissionRateBps,
    paymentAmountCents,
    paidAt: new Date(input.paidAt).toISOString(),
    sourceSnapshotHash: input.attribution.snapshotHash,
  };

  return {
    eligible: true,
    snapshot: {
      ...body,
      snapshotHash: createHash('sha256').update(JSON.stringify(body)).digest('hex'),
    },
  };
}
