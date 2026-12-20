import { describe, expect, it } from 'vitest';
import {
  asaasAmountToCents,
  normalizeAsaasFinancialEvent,
} from '@/lib/asaas-financial-normalizer';

const base = {
  id: 'evt-fin-1',
  event: 'PAYMENT_PARTIALLY_REFUNDED',
  payment: {
    id: 'pay-fin-1',
    subscription: 'sub-fin-1',
    value: 1200,
    currency: 'BRL',
  },
};

describe('Asaas financial normalizer v2 — pure facts', () => {
  it('converte valores decimais em centavos sem arredondamento binário', () => {
    expect(asaasAmountToCents(99.9)).toBe(9990);
    expect(asaasAmountToCents('1200.05')).toBe(120005);
    expect(asaasAmountToCents('1.2')).toBe(120);
    expect(asaasAmountToCents('-1')).toBeNull();
    expect(asaasAmountToCents('1.234')).toBeNull();
    expect(asaasAmountToCents(Number.NaN)).toBeNull();
  });

  it('soma todos os refunds DONE e ignora PENDING/CANCELLED', () => {
    const result = normalizeAsaasFinancialEvent({
      ...base,
      payment: {
        ...base.payment,
        refunds: [
          { status: 'DONE', value: 10.25 },
          { status: 'PENDING', value: 30 },
          { status: 'CANCELLED', value: 5 },
          { status: 'DONE', value: 2.75 },
        ],
      },
    });
    expect(result?.cumulativeRefundedAmountCents).toBe(1300);
    expect(result?.refundEvidence).toBe('present');
    expect(result?.originalAmountCents).toBe(120000);
  });

  it('distingue refunds ausente de array presente sem itens', () => {
    const absent = normalizeAsaasFinancialEvent(base);
    const empty = normalizeAsaasFinancialEvent({
      ...base,
      payment: { ...base.payment, refunds: [] },
    });
    expect(absent?.refundEvidence).toBe('missing');
    expect(absent?.cumulativeRefundedAmountCents).toBeNull();
    expect(empty?.refundEvidence).toBe('present');
    expect(empty?.cumulativeRefundedAmountCents).toBe(0);
  });

  it('falha fechado quando refunds tem status desconhecido ou valor inválido', () => {
    expect(normalizeAsaasFinancialEvent({
      ...base,
      payment: { ...base.payment, refunds: [{ status: 'PROCESSING', value: 5 }] },
    })).toBeNull();
    expect(normalizeAsaasFinancialEvent({
      ...base,
      payment: { ...base.payment, refunds: [{ status: 'DONE', value: 'x' }] },
    })).toBeNull();
  });

  it('rejeita total DONE maior que o valor original', () => {
    expect(normalizeAsaasFinancialEvent({
      ...base,
      payment: {
        ...base.payment,
        refunds: [{ status: 'DONE', value: 1200.01 }],
      },
    })).toBeNull();
  });

  it('normaliza chargeback REQUESTED como abertura, sem marcar perda', () => {
    const result = normalizeAsaasFinancialEvent({
      ...base,
      event: 'PAYMENT_CHARGEBACK_REQUESTED',
      payment: {
        ...base.payment,
        chargeback: {
          id: 'cb-1',
          status: 'REQUESTED',
          disputeStatus: 'REQUESTED',
          value: 250,
        },
      },
    });
    expect(result?.chargebackId).toBe('cb-1');
    expect(result?.chargebackAmountCents).toBe(25000);
    expect(result?.chargebackState).toBe('opened');
  });

  it('mantém DISPUTE_LOST como débito pendente, não definitivo', () => {
    const result = normalizeAsaasFinancialEvent({
      ...base,
      event: 'PAYMENT_CHARGEBACK_DISPUTE',
      payment: {
        ...base.payment,
        chargeback: { id: 'cb-2', status: 'DISPUTE_LOST', value: 250 },
      },
    });
    expect(result?.chargebackState).toBe('debit_pending');
  });

  it('marca disputa vencida como aguardando reversão financeira', () => {
    const result = normalizeAsaasFinancialEvent({
      ...base,
      event: 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL',
      payment: {
        ...base.payment,
        chargeback: { id: 'cb-3', status: 'REVERSED', value: 250 },
      },
    });
    expect(result?.chargebackState).toBe('won_pending_reversal');
  });

  it('só libera chargeback REVERSED quando evento de recebimento confirma retorno', () => {
    const result = normalizeAsaasFinancialEvent({
      ...base,
      event: 'PAYMENT_RECEIVED',
      payment: {
        ...base.payment,
        chargeback: { id: 'cb-4', status: 'REVERSED', value: 250 },
      },
    });
    expect(result?.chargebackState).toBe('released');
  });

  it('reconhece débito definitivo apenas com chargeback DONE', () => {
    const result = normalizeAsaasFinancialEvent({
      ...base,
      event: 'PAYMENT_REFUNDED',
      payment: {
        ...base.payment,
        chargeback: { id: 'cb-5', status: 'DONE', value: 250 },
      },
    });
    expect(result?.chargebackState).toBe('debited');
  });

  it('não confunde PAYMENT_REFUNDED sem chargeback com chargeback', () => {
    const result = normalizeAsaasFinancialEvent({
      ...base,
      event: 'PAYMENT_REFUNDED',
      payment: { ...base.payment, refunds: [{ status: 'DONE', value: 1200 }] },
    });
    expect(result?.chargebackId).toBeNull();
    expect(result?.chargebackState).toBeNull();
    expect(result?.cumulativeRefundedAmountCents).toBe(120000);
  });

  it('rejeita evento sem identidade ou tipo suportado', () => {
    expect(normalizeAsaasFinancialEvent({ ...base, id: '' })).toBeNull();
    expect(normalizeAsaasFinancialEvent({ ...base, event: 'PAYMENT_CREATED' })).toBeNull();
    expect(normalizeAsaasFinancialEvent({ ...base, payment: { value: 10 } })).toBeNull();
  });
});
