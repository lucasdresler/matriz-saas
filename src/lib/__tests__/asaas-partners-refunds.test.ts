import { describe, expect, it } from 'vitest';
import { buildAffiliateRefundOutboxEntry } from '@/lib/asaas-partners-refunds';

const snapshot = {
  paymentId: 'pay-refund-1',
  currency: 'BRL',
  originalAmountCents: 9990,
  snapshotHash: 'a'.repeat(64),
};
const payload = (event: string, refunds: unknown[], value = 99.9) => ({
  id: 'evt-refund-1',
  event,
  payment: { id: 'pay-refund-1', value, currency: 'BRL', refunds },
});

describe('Partners refund outbox contract', () => {
  it('soma apenas refunds DONE e produz payload cumulativo', () => {
    const result = buildAffiliateRefundOutboxEntry(payload('PAYMENT_PARTIALLY_REFUNDED', [
      { status: 'DONE', value: 20 },
      { status: 'PENDING', value: 10 },
      { status: 'CANCELLED', value: 5 },
    ]), snapshot);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.entry.payload.cumulativeRefundedAmount).toBe(20);
      expect(result.entry.idempotency_key).toContain(':refund:2000');
    }
  });

  it('não trata refunds ausente como zero', () => {
    const result = buildAffiliateRefundOutboxEntry({
      id: 'evt-refund-1',
      event: 'PAYMENT_PARTIALLY_REFUNDED',
      payment: { id: 'pay-refund-1', value: 99.9, currency: 'BRL' },
    }, snapshot);
    expect(result).toEqual({ ok: false, reason: 'refund_evidence_missing' });
  });

  it('recusa snapshot de outro pagamento ou valor original divergente', () => {
    const body = payload('PAYMENT_PARTIALLY_REFUNDED', [{ status: 'DONE', value: 20 }]);
    expect(buildAffiliateRefundOutboxEntry(body, { ...snapshot, paymentId: 'other' })).toEqual({
      ok: false, reason: 'snapshot_mismatch',
    });
    expect(buildAffiliateRefundOutboxEntry(body, { ...snapshot, originalAmountCents: 5000 })).toEqual({
      ok: false, reason: 'snapshot_mismatch',
    });
  });

  it('exige que PAYMENT_REFUNDED represente o total integral', () => {
    const result = buildAffiliateRefundOutboxEntry(
      payload('PAYMENT_REFUNDED', [{ status: 'DONE', value: 20 }]),
      snapshot,
    );
    expect(result).toEqual({ ok: false, reason: 'event_type_amount_mismatch' });
  });

  it('não aceita total DONE acima do valor original', () => {
    const result = buildAffiliateRefundOutboxEntry(
      payload('PAYMENT_PARTIALLY_REFUNDED', [{ status: 'DONE', value: 100 }]),
      snapshot,
    );
    expect(result).toEqual({ ok: false, reason: 'unsupported_or_invalid_event' });
  });
});
