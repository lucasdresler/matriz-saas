import { query, withTransaction } from '@/lib/db';
import { insertOutboxEntries } from '@/lib/asaas-outbox';
import { buildAffiliateRefundOutboxEntry } from '@/lib/asaas-partners-refunds';
import { normalizeAsaasFinancialEvent } from '@/lib/asaas-financial-normalizer';

/** Recupera eventos persistidos enquanto a integração estava desabilitada. */
export async function enqueuePreviouslyReceivedAffiliateRefunds(limit = 500): Promise<{ scanned: number; enqueued: number; skipped: number }> {
  if (process.env.PARTNERS_FINANCIAL_V2_ENABLED !== 'true') {
    throw new Error('PARTNERS_FINANCIAL_V2_ENABLED precisa estar true para executar a recuperação.');
  }
  const safeLimit = Math.max(1, Math.min(2000, Math.floor(limit)));
  const allEvents: Array<{ event_id: string; payload: any }> = [];
  let cursor = '';
  while (true) {
    const page = await query(
      `SELECT e.event_id, e.payload
       FROM public.asaas_webhook_events e
       WHERE e.event_type IN ('PAYMENT_PARTIALLY_REFUNDED', 'PAYMENT_REFUNDED')
         AND e.payload IS NOT NULL AND e.event_id > $1
       ORDER BY e.event_id ASC LIMIT $2;`,
      [cursor, safeLimit]
    );
    allEvents.push(...page.rows);
    if (page.rows.length < safeLimit) break;
    cursor = String(page.rows[page.rows.length - 1].event_id);
  }

  let enqueued = 0;
  let skipped = 0;
  // A tabela de eventos não possui timestamp de criação. Agrupamos por cobrança
  // e encaminhamos somente o maior acumulado DONE para evitar regressão se a
  // consulta devolver eventos fora da ordem temporal.
  const latestByPayment = new Map<string, { event_id: string; payload: any; cumulative: number }>();
  for (const event of allEvents) {
    const payload = typeof event.payload === 'string' ? JSON.parse(event.payload) : event.payload;
    const facts = normalizeAsaasFinancialEvent(payload);
    if (!facts || facts.cumulativeRefundedAmountCents === null) { skipped += 1; continue; }
    const current = latestByPayment.get(facts.paymentId);
    if (!current || facts.cumulativeRefundedAmountCents > current.cumulative ||
        (facts.cumulativeRefundedAmountCents === current.cumulative && facts.eventType === 'PAYMENT_REFUNDED')) {
      latestByPayment.set(facts.paymentId, { event_id: event.event_id, payload, cumulative: facts.cumulativeRefundedAmountCents });
    }
  }
  for (const event of latestByPayment.values()) {
    await withTransaction(async (client) => {
      const payload = event.payload;
      const paymentId = String(payload?.payment?.id || '');
      const snapshotResult = await client.query(
        `SELECT asaas_payment_id, currency, original_amount, snapshot_hash
         FROM public.affiliate_payment_installment_snapshots WHERE asaas_payment_id = $1 LIMIT 1;`,
        [paymentId]
      );
      const row = snapshotResult.rows[0];
      const built = buildAffiliateRefundOutboxEntry(payload, row ? {
        paymentId: String(row.asaas_payment_id), currency: String(row.currency),
        originalAmountCents: Math.round(Number(row.original_amount) * 100), snapshotHash: String(row.snapshot_hash),
      } : null);
      if (!built.ok) { skipped += 1; return; }
      enqueued += await insertOutboxEntries(client, [built.entry]);
    });
  }
  return { scanned: allEvents.length, enqueued, skipped };
}
