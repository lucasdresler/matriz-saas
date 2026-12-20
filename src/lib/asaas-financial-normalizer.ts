/**
 * Normalização financeira Asaas — camada pura, sem efeitos colaterais.
 *
 * Não envia eventos ao Partners nem altera o webhook legado. A camada de
 * integração só poderá consumir estes fatos após existir snapshot imutável
 * de valor elegível/taxa por cobrança ou parcela.
 */

export type AsaasFinancialEventType =
  | 'PAYMENT_PARTIALLY_REFUNDED'
  | 'PAYMENT_REFUNDED'
  | 'PAYMENT_REFUND_IN_PROGRESS'
  | 'PAYMENT_REFUND_DENIED'
  | 'PAYMENT_CHARGEBACK_REQUESTED'
  | 'PAYMENT_CHARGEBACK_DISPUTE'
  | 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL'
  | 'PAYMENT_CONFIRMED'
  | 'PAYMENT_RECEIVED';

export type ChargebackFinancialState =
  | 'opened'
  | 'debit_pending'
  | 'won_pending_reversal'
  | 'released'
  | 'debited'
  | 'unknown';

export interface AsaasFinancialFacts {
  schemaVersion: 2;
  eventId: string;
  eventType: AsaasFinancialEventType;
  paymentId: string;
  subscriptionId: string | null;
  installmentId: string | null;
  originalAmountCents: number | null;
  cumulativeRefundedAmountCents: number | null;
  refundEvidence: 'present' | 'missing';
  chargebackId: string | null;
  chargebackAmountCents: number | null;
  chargebackState: ChargebackFinancialState | null;
  currency: string;
}

type UnknownRecord = Record<string, unknown>;

function record(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Converte valor decimal para centavos sem usar aritmética binária. */
export function asaasAmountToCents(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  const raw = typeof value === 'number' ? value.toFixed(2) : value.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  const cents = Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
  return Number.isSafeInteger(cents) ? cents : null;
}

function normalizeChargebackState(
  eventType: AsaasFinancialEventType,
  status: unknown
): ChargebackFinancialState {
  const normalized = typeof status === 'string' ? status.toUpperCase() : '';
  if (normalized === 'DONE') return 'debited';
  if (normalized === 'REVERSED') {
    return eventType === 'PAYMENT_RECEIVED' ? 'released' : 'won_pending_reversal';
  }
  if (normalized === 'DISPUTE_LOST') return 'debit_pending';
  if (normalized === 'REQUESTED' || normalized === 'IN_DISPUTE') return 'opened';
  if (eventType === 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL') return 'won_pending_reversal';
  return 'unknown';
}

/**
 * Retorna null quando a identidade mínima do evento está ausente ou quando
 * refunds[] contém dados monetários/status que não podem ser conciliados.
 * Ausência de refunds[] é distinta de total zero: não prova ausência de
 * estornos e nunca deve ser interpretada como reversão/liberação.
 */
export function normalizeAsaasFinancialEvent(input: unknown): AsaasFinancialFacts | null {
  const payload = record(input);
  const payment = record(payload?.payment);
  const eventId = nonEmptyString(payload?.id);
  const paymentId = nonEmptyString(payment?.id);
  const eventType = nonEmptyString(payload?.event) as AsaasFinancialEventType | null;
  const supported = new Set<AsaasFinancialEventType>([
    'PAYMENT_PARTIALLY_REFUNDED',
    'PAYMENT_REFUNDED',
    'PAYMENT_REFUND_IN_PROGRESS',
    'PAYMENT_REFUND_DENIED',
    'PAYMENT_CHARGEBACK_REQUESTED',
    'PAYMENT_CHARGEBACK_DISPUTE',
    'PAYMENT_AWAITING_CHARGEBACK_REVERSAL',
    'PAYMENT_CONFIRMED',
    'PAYMENT_RECEIVED',
  ]);
  if (!eventId || !paymentId || !eventType || !supported.has(eventType)) return null;

  const originalAmountCents = asaasAmountToCents(payment?.value);
  const refunds = payment?.refunds;
  let cumulativeRefundedAmountCents: number | null = null;
  let refundEvidence: 'present' | 'missing' = 'missing';

  if (Array.isArray(refunds)) {
    refundEvidence = 'present';
    let total = 0;
    for (const rawRefund of refunds) {
      const refund = record(rawRefund);
      const status = nonEmptyString(refund?.status)?.toUpperCase();
      if (!refund || !status || !['DONE', 'PENDING', 'CANCELLED'].includes(status)) return null;
      if (status === 'DONE') {
        const cents = asaasAmountToCents(refund.value);
        if (cents === null || cents <= 0) return null;
        total += cents;
        if (!Number.isSafeInteger(total)) return null;
      }
    }
    if (originalAmountCents !== null && total > originalAmountCents) return null;
    cumulativeRefundedAmountCents = total;
  }

  const chargeback = record(payment?.chargeback);
  const chargebackId = nonEmptyString(chargeback?.id);
  const chargebackAmountCents = chargeback
    ? asaasAmountToCents(chargeback.value)
    : null;
  const chargebackState = chargeback
    ? normalizeChargebackState(eventType, chargeback.status ?? chargeback.disputeStatus)
    : eventType === 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL'
      ? 'won_pending_reversal'
      : null;

  return {
    schemaVersion: 2,
    eventId,
    eventType,
    paymentId,
    subscriptionId: nonEmptyString(payment?.subscription),
    installmentId: nonEmptyString(record(payment?.installment)?.id),
    originalAmountCents,
    cumulativeRefundedAmountCents,
    refundEvidence,
    chargebackId,
    chargebackAmountCents,
    chargebackState,
    currency: nonEmptyString(payment?.currency) || 'BRL',
  };
}
