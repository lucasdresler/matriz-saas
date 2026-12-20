import { describe, expect, it } from 'vitest';
import { buildAffiliateInstallmentSnapshot } from '@/lib/affiliate-installment-snapshot';
import { hashAffiliatePricingSnapshot, type AffiliatePricingSnapshot } from '@/lib/affiliate-referral';

const source: AffiliatePricingSnapshot = {
  schemaVersion: 1,
  planId: 'atende_starter',
  category: 'saas',
  billingCycle: 'monthly',
  originalAmountCents: 9900,
  eligibleAmountCents: 9900,
  commissionRateBps: 2000,
  currency: 'BRL',
  pricingSource: 'checkout_catalog_v1',
};
const attribution = {
  affiliateCode: 'AL-A1B2C3D4',
  planId: 'atende_starter',
  category: 'saas' as const,
  billingCycle: 'monthly' as const,
  snapshot: source,
  snapshotHash: hashAffiliatePricingSnapshot(source),
};
const base = {
  paymentId: 'pay-installment-1',
  subscriptionId: 'sub-1',
  paymentAmount: 99,
  currency: 'BRL',
  paidAt: '2026-12-17T12:00:00.000Z',
  attribution,
};

describe('affiliate installment snapshot', () => {
  it('creates a deterministic per-payment snapshot when the settled amount matches the contract', () => {
    const first = buildAffiliateInstallmentSnapshot(base);
    const second = buildAffiliateInstallmentSnapshot(base);
    expect(first.eligible).toBe(true);
    expect(second.eligible).toBe(true);
    if (first.eligible && second.eligible) {
      expect(first.snapshot.paymentId).toBe('pay-installment-1');
      expect(first.snapshot.eligibleAmountCents).toBe(9900);
      expect(first.snapshot.commissionRateBps).toBe(2000);
      expect(first.snapshot.sourceSnapshotHash).toBe(hashAffiliatePricingSnapshot(source));
      expect(first.snapshot.snapshotHash).toBe(second.snapshot.snapshotHash);
    }
  });

  it('fails closed when a payment amount differs from the contracted amount', () => {
    const result = buildAffiliateInstallmentSnapshot({ ...base, paymentAmount: 49.5 });
    expect(result).toEqual({ eligible: false, reason: 'amount_does_not_match_contract' });
  });

  it('does not infer a commission base for annual installments', () => {
    const annual = {
      ...base,
      paymentAmount: 99,
      attribution: (() => {
        const annualSnapshot = { ...source, billingCycle: 'yearly' as const, originalAmountCents: 118800, eligibleAmountCents: 118800 };
        return { ...attribution, billingCycle: 'yearly' as const, snapshot: annualSnapshot, snapshotHash: hashAffiliatePricingSnapshot(annualSnapshot) };
      })(),
    };
    expect(buildAffiliateInstallmentSnapshot(annual)).toEqual({
      eligible: false,
      reason: 'amount_does_not_match_contract',
    });
  });

  it('rejects a missing payment id', () => {
    expect(buildAffiliateInstallmentSnapshot({ ...base, paymentId: ' ' })).toEqual({
      eligible: false,
      reason: 'missing_payment_id',
    });
  });

  it('rejects invalid and non-positive payment amounts', () => {
    expect(buildAffiliateInstallmentSnapshot({ ...base, paymentAmount: 0 })).toEqual({
      eligible: false,
      reason: 'invalid_payment_amount',
    });
    expect(buildAffiliateInstallmentSnapshot({ ...base, paymentAmount: Number.NaN })).toEqual({
      eligible: false,
      reason: 'invalid_payment_amount',
    });
  });

  it('rejects currencies other than BRL', () => {
    expect(buildAffiliateInstallmentSnapshot({ ...base, currency: 'USD' })).toEqual({
      eligible: false,
      reason: 'currency_mismatch',
    });
  });

  it('rejects an invalid source snapshot hash', () => {
    expect(buildAffiliateInstallmentSnapshot({
      ...base,
      attribution: { ...attribution, snapshotHash: 'a'.repeat(64) },
    })).toEqual({ eligible: false, reason: 'invalid_source_snapshot' });
  });

  it('rejects an eligible amount greater than the original amount', () => {
    expect(buildAffiliateInstallmentSnapshot({
      ...base,
      attribution: {
        ...attribution,
        snapshot: { ...source, eligibleAmountCents: 10000 },
      },
    })).toEqual({ eligible: false, reason: 'invalid_source_snapshot' });
  });

  it('rejects an invalid paid-at timestamp', () => {
    expect(buildAffiliateInstallmentSnapshot({ ...base, paidAt: 'not-a-date' })).toEqual({
      eligible: false,
      reason: 'invalid_paid_at',
    });
  });
});
