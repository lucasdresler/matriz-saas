import { describe, expect, it } from 'vitest';
import { buildAffiliateChargebackPayload } from '@/lib/asaas-partners-chargebacks';

const event = (type: string, status: string) => ({
  id: 'evt-cb-1', event: type,
  payment: { id: 'pay-cb-1', value: 100, currency: 'BRL',
    chargeback: { id: 'cb-1', value: 25, status } },
});

describe('Partners chargeback contract', () => {
  it('converte abertura de disputa em reserva, sem débito', () => {
    expect(buildAffiliateChargebackPayload(event('PAYMENT_CHARGEBACK_REQUESTED', 'REQUESTED'))?.chargebackState).toBe('opened');
  });
  it('DISPUTE_LOST permanece pendente e não é débito', () => {
    expect(buildAffiliateChargebackPayload(event('PAYMENT_CHARGEBACK_DISPUTE', 'DISPUTE_LOST'))?.chargebackState).toBe('debit_pending');
  });
  it('DONE é débito efetivo', () => {
    expect(buildAffiliateChargebackPayload(event('PAYMENT_CHARGEBACK_DISPUTE', 'DONE'))?.chargebackState).toBe('debited');
  });
  it('REVERSED em PAYMENT_AWAITING_CHARGEBACK_REVERSAL não libera ainda', () => {
    expect(buildAffiliateChargebackPayload(event('PAYMENT_AWAITING_CHARGEBACK_REVERSAL', 'REVERSED'))?.chargebackState).toBe('won_pending_reversal');
  });
  it('REVERSED em PAYMENT_RECEIVED confirma recuperação e libera', () => {
    expect(buildAffiliateChargebackPayload(event('PAYMENT_RECEIVED', 'REVERSED'))?.chargebackState).toBe('released');
  });
  it('recusa payload sem chargeback identificável', () => {
    expect(buildAffiliateChargebackPayload({ id:'e', event:'PAYMENT_CHARGEBACK_REQUESTED', payment:{id:'p'} })).toBeNull();
  });
});
