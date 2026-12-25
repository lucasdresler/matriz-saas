import { createHash, createHmac } from 'node:crypto';
import { query } from '@/lib/db';

const AFFILIATE_CODE_PATTERN = /^AL-(?:[A-F0-9]{8}|[0-9]{5})$/;

export type AffiliateCategory = 'saas' | 'hosting' | 'website' | 'custom';

export function getAffiliateCategoryForModule(module: string): AffiliateCategory | null {
  if (module === 'hospedagem' || module === 'vps') return 'hosting';
  // Os produtos comerciais SaaS são Agenda, Atende, Hub/Combo, Destrava, Cobrança,
  // Reputação e GED. CRM é módulo integrante do Atende/Combos, não produto separado.
  if (['combo', 'destrava', 'agenda', 'atendimento', 'cobranca', 'reputacao', 'ged'].includes(module)) return 'saas';
  return null;
}

export function buildAffiliateExternalReference(
  affiliateCode: string | null,
  planId: string,
  billingCycle: 'monthly' | 'yearly' | 'one_time'
): string | undefined {
  const code = normalizeAffiliateCode(affiliateCode);
  if (!code) return undefined;
  return `affiliate:${code}:${planId}:${billingCycle}`;
}

export function buildHostingAffiliateExternalReference(
  planId: string,
  domain: string,
  affiliateCode: string | null,
  billingCycle: 'monthly' | 'yearly' | 'one_time'
): string {
  const base = `hosting:${planId}:${domain}`;
  const code = normalizeAffiliateCode(affiliateCode);
  return code ? `${base}:affiliate:${code}:${billingCycle}` : base;
}

export function parseHostingAffiliateExternalReference(value: unknown): (Omit<AffiliatePaymentReference, 'originalAmount'> & { domain: string }) | null {
  if (typeof value !== 'string') return null;
  const match = value.match(/^hosting:([a-zA-Z0-9_-]{1,100}):([a-z0-9.-]{1,253}):affiliate:(AL-(?:[A-F0-9]{8}|[0-9]{5})):(monthly|yearly)$/i);
  if (!match) return null;
  const code = normalizeAffiliateCode(match[3]);
  if (!code) return null;
  return {
    affiliateCode: code,
    planId: match[1],
    domain: match[2],
    category: 'hosting',
    billingCycle: match[4] as 'monthly' | 'yearly',
  };
}

export interface AffiliatePaymentReference {
  affiliateCode: string;
  planId: string;
  category: AffiliateCategory;
  billingCycle: 'monthly' | 'yearly' | 'one_time';
  originalAmount: number;
  eligibleAmount?: number;
  paymentId?: string;
  subscriptionId?: string;
  pricingSource?: string;
  manualLeadProtocol?: string | null;
}

export interface AffiliatePricingSnapshot {
  schemaVersion: 1;
  planId: string;
  category: AffiliateCategory;
  billingCycle: 'monthly' | 'yearly' | 'one_time';
  originalAmountCents: number;
  eligibleAmountCents: number;
  commissionRateBps: number;
  currency: 'BRL';
  pricingSource: string;
}

export function buildAffiliatePricingSnapshot(input: Omit<AffiliatePaymentReference, 'paymentId' | 'subscriptionId'>): AffiliatePricingSnapshot {
  const originalAmountCents = Math.round(input.originalAmount * 100);
  const eligibleAmountCents = Math.round((input.eligibleAmount ?? input.originalAmount) * 100);
  const commissionRateBps = input.category === 'saas' ? 1500
    : input.category === 'hosting' ? 1200
    : (input.category === 'website' || input.category === 'custom') ? 1000 : -1;
  const recurringCategory = input.category === 'saas' || input.category === 'hosting';
  const validCycle = recurringCategory
    ? input.billingCycle === 'monthly' || input.billingCycle === 'yearly'
    : input.billingCycle === 'one_time';
  if (!Number.isSafeInteger(originalAmountCents) || originalAmountCents <= 0
    || !Number.isSafeInteger(eligibleAmountCents) || eligibleAmountCents <= 0
    || eligibleAmountCents > originalAmountCents || commissionRateBps < 0 || !validCycle) {
    throw new Error('Snapshot econômico de afiliado inválido.');
  }
  return {
    schemaVersion: 1,
    planId: input.planId,
    category: input.category,
    billingCycle: input.billingCycle,
    originalAmountCents,
    eligibleAmountCents,
    commissionRateBps,
    currency: 'BRL',
    pricingSource: input.pricingSource || 'checkout_catalog_v1',
  };
}

export function hashAffiliatePricingSnapshot(snapshot: AffiliatePricingSnapshot): string {
  return createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
}

export function normalizeAffiliateCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return AFFILIATE_CODE_PATTERN.test(code) ? code : null;
}

function cookieValue(cookieHeader: string, name: string): string | null {
  const prefix = `${name}=`;
  const item = cookieHeader.split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix));
  if (!item) return null;
  try {
    return decodeURIComponent(item.slice(prefix.length));
  } catch {
    return null;
  }
}

export function normalizeAffiliateClickAt(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(trimmed) || !Number.isFinite(Date.parse(trimmed))) return null;
  return trimmed;
}

export function normalizeAffiliateClickProof(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return /^[a-f0-9]{64}$/i.test(trimmed) ? trimmed.toLowerCase() : null;
}

export function getAffiliateCodeFromRequest(request: Request): string | null {
  const cookieHeader = request.headers.get('cookie') || '';
  return normalizeAffiliateCode(cookieValue(cookieHeader, 'alllogic_partner_ref_client'))
    || normalizeAffiliateCode(cookieValue(cookieHeader, 'alllogic_partner_ref'));
}

export function getAffiliateClickAtFromRequest(request: Request): string | null {
  const cookieHeader = request.headers.get('cookie') || '';
  return normalizeAffiliateClickAt(cookieValue(cookieHeader, 'alllogic_partner_ref_client_clicked_at'))
    || normalizeAffiliateClickAt(cookieValue(cookieHeader, 'alllogic_partner_ref_clicked_at'));
}

export function getAffiliateClickProofFromRequest(request: Request): string | null {
  const cookieHeader = request.headers.get('cookie') || '';
  return normalizeAffiliateClickProof(cookieValue(cookieHeader, 'alllogic_partner_ref_client_click_proof'))
    || normalizeAffiliateClickProof(cookieValue(cookieHeader, 'alllogic_partner_ref_click_proof'));
}

export interface AffiliateProspectIdentity {
  email?: unknown;
  phone?: unknown;
  cnpj?: unknown;
  currentAffiliateCode?: string | null;
  currentAffiliateClickedAt?: string | null;
  currentAffiliateClickProof?: string | null;
}

/**
 * Resolve manual-lead precedence through the signed Partners API.
 * If the bridge is not configured, preserve the existing cookie attribution.
 */
export async function resolveAffiliateAttributionFromRequest(
  request: Request,
  prospect: AffiliateProspectIdentity
): Promise<{ affiliateCode: string | null; manualLeadProtocol: string | null }> {
  const currentAffiliateCode = normalizeAffiliateCode(
    prospect.currentAffiliateCode === undefined
      ? getAffiliateCodeFromRequest(request)
      : prospect.currentAffiliateCode
  );
  const currentAffiliateClickedAt = prospect.currentAffiliateClickedAt === undefined
    ? getAffiliateClickAtFromRequest(request)
    : prospect.currentAffiliateClickedAt;
  const currentAffiliateClickProof = prospect.currentAffiliateClickProof === undefined
    ? getAffiliateClickProofFromRequest(request)
    : prospect.currentAffiliateClickProof;
  const endpoint = process.env.ALLLOGIC_PARTNERS_LEAD_LOOKUP_URL?.trim() || '';
  const secret = process.env.ALLLOGIC_PARTNERS_WEBHOOK_SECRET?.trim() || '';

  // O segredo HMAC também atende ao webhook financeiro. A ausência da URL
  // opcional de lookup não pode bloquear o checkout antes da ativação da ponte.
  if (!endpoint) return { affiliateCode: currentAffiliateCode, manualLeadProtocol: null };
  if (!secret) throw new Error('Integração de atribuição manual do AllLogic Partners incompleta.');

  const url = new URL(endpoint);
  if (url.protocol !== 'https:' ||
      (url.hostname !== 'alllogiconline.com.br' && !url.hostname.endsWith('.alllogiconline.com.br')) ||
      !url.pathname.endsWith('/api/affiliate-lead-attribution.php')) {
    throw new Error('Endpoint de atribuição manual do AllLogic Partners inválido.');
  }

  const email = typeof prospect.email === 'string' ? prospect.email.trim().toLowerCase() : '';
  const phone = typeof prospect.phone === 'string' ? prospect.phone.replace(/\D/g, '') : '';
  const cnpj = typeof prospect.cnpj === 'string' ? prospect.cnpj.replace(/\D/g, '') : '';
  if (!email || phone.length < 10) return { affiliateCode: currentAffiliateCode, manualLeadProtocol: null };

  const payload = {
    schemaVersion: 1,
    email,
    phone,
    cnpj: cnpj.length === 14 ? cnpj : '',
    currentAffiliateCode,
    currentAffiliateClickedAt: currentAffiliateClickedAt || null,
    currentAffiliateClickProof: currentAffiliateClickProof || null,
  };
  const rawBody = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', secret).update(timestamp + '.' + rawBody).digest('hex');
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-AllLogic-Timestamp': timestamp,
      'X-AllLogic-Signature': signature,
    },
    body: rawBody,
    cache: 'no-store',
    signal: AbortSignal.timeout(3000),
  });
  const data = await response.json() as { ok?: boolean; affiliateCode?: unknown; protocol?: unknown; source?: unknown; error?: string };
  if (!response.ok || data.ok !== true) {
    throw new Error(data.error || 'Não foi possível validar a atribuição manual.');
  }
  const protocol = typeof data.protocol === 'string' && /^ALP-\d{8}-[A-F0-9]{8}$/.test(data.protocol)
    && data.source === 'manual_lead' ? data.protocol : null;
  return { affiliateCode: normalizeAffiliateCode(data.affiliateCode), manualLeadProtocol: protocol };
}

export async function resolveAffiliateCodeFromRequest(request: Request, prospect: AffiliateProspectIdentity): Promise<string | null> {
  return (await resolveAffiliateAttributionFromRequest(request, prospect)).affiliateCode;
}

export async function registerAffiliatePaymentReference(input: AffiliatePaymentReference): Promise<void> {
  const code = normalizeAffiliateCode(input.affiliateCode);
  if (!code || (!input.paymentId && !input.subscriptionId)) return;
  if (input.manualLeadProtocol && !/^ALP-\d{8}-[A-F0-9]{8}$/.test(input.manualLeadProtocol)) {
    throw new Error('Protocolo de lead manual inválido para referência de pagamento.');
  }

  const snapshot = buildAffiliatePricingSnapshot(input);
  const snapshotJson = JSON.stringify(snapshot);
  const snapshotHash = hashAffiliatePricingSnapshot(snapshot);
  await query(
    `INSERT INTO public.affiliate_payment_refs
       (affiliate_code, plan_id, category, billing_cycle, asaas_payment_id, asaas_subscription_id,
        original_amount, eligible_amount, commission_rate_bps, currency, pricing_snapshot,
        snapshot_version, snapshot_hash, snapshot_captured_at, manual_lead_protocol)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, 1, $12, timezone('utc'::text, now()), $13)
     ON CONFLICT DO NOTHING;`,
    [
      code, input.planId, input.category, input.billingCycle,
      input.paymentId || null, input.subscriptionId || null,
      snapshot.originalAmountCents / 100, snapshot.eligibleAmountCents / 100,
      snapshot.commissionRateBps, snapshot.currency, snapshotJson, snapshotHash, input.manualLeadProtocol || null,
    ]
  );
}
