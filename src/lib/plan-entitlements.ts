import { query } from '@/lib/db';
import { getPlanIncludedModules, SAAS_PLANS, type PlanConfig } from '@/types/pricing';

export interface OrgEntitlements {
  organizationId: string;
  slug: string;
  planName: string;
  category: string;
  isMaster: boolean;
  isActiveSubscriber: boolean;
  isTrialExpired: boolean;
  trialEndsAt: string | null;
  allowedModules: string[];
  quotas: {
    professionalsLimit: number;
    conversationsLimit: number;
    cobrancaMonthlyLimit: number;
    reputacaoMonthlyLimit: number;
    gedStorageBytesLimit: number;
  };
}

const GB = 1024 * 1024 * 1024;
const ALL_MODULES = ['agenda', 'atendimento', 'crm', 'cobranca', 'reputacao', 'ged'];

function normalizeText(value: string | null | undefined): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function matchPlanConfig(planName?: string | null, category?: string | null): PlanConfig | null {
  const normPlan = normalizeText(planName);
  if (normPlan) {
    for (const plan of Object.values(SAAS_PLANS)) {
      if (plan.id.toLowerCase() === normPlan || normalizeText(plan.name) === normPlan) {
        return plan;
      }
    }
    if (normPlan.includes('destrava')) return SAAS_PLANS.destrava;
    if (normPlan.includes('atende combo')) return SAAS_PLANS['atende-combo'];
    if (normPlan.includes('combo') || normPlan.includes('hub pro') || normPlan.includes('unificado')) {
      return SAAS_PLANS.combo;
    }
    if (normPlan.includes('atende pro')) return SAAS_PLANS.pro;
    if (normPlan.includes('atende start') || normPlan.includes('starter')) return SAAS_PLANS.starter;
    if (normPlan.includes('10 prof') || normPlan.includes('agenda avancado') || normPlan.includes('agenda_avancado')) {
      return SAAS_PLANS.agenda_avancado;
    }
    if (normPlan.includes('5 prof') || normPlan.includes('agenda intermediario') || normPlan.includes('agenda_intermediario')) {
      return SAAS_PLANS.agenda_intermediario;
    }
    if (normPlan.includes('1 prof') || normPlan.includes('agenda inicial') || normPlan.includes('agenda_inicial')) {
      return SAAS_PLANS.agenda_inicial;
    }
    if (normPlan.includes('cobranca escala')) return SAAS_PLANS['cobranca-escala'];
    if (normPlan.includes('cobranca pro')) return SAAS_PLANS['cobranca-pro'];
    if (normPlan.includes('cobranca')) return SAAS_PLANS['cobranca-start'];
    if (normPlan.includes('reputacao escala')) return SAAS_PLANS['reputacao-escala'];
    if (normPlan.includes('reputacao pro')) return SAAS_PLANS['reputacao-pro'];
    if (normPlan.includes('reputacao')) return SAAS_PLANS['reputacao-start'];
    if (normPlan.includes('ged escala')) return SAAS_PLANS['ged-escala'];
    if (normPlan.includes('ged pro')) return SAAS_PLANS['ged-pro'];
    if (normPlan.includes('ged')) return SAAS_PLANS['ged-start'];
  }

  const normCat = normalizeText(category);
  if (normCat === 'destrava') return SAAS_PLANS.destrava;
  if (normCat === 'combo') return SAAS_PLANS.combo;
  if (normCat === 'atendimento') return SAAS_PLANS.pro;
  if (normCat === 'agenda') return SAAS_PLANS.agenda_inicial;
  if (normCat === 'cobranca') return SAAS_PLANS['cobranca-start'];
  if (normCat === 'reputacao') return SAAS_PLANS['reputacao-start'];
  if (normCat === 'ged') return SAAS_PLANS['ged-start'];

  return null;
}

export function resolvePlanQuotas(plan: PlanConfig | null, isMaster: boolean) {
  if (isMaster) {
    return {
      professionalsLimit: 1000,
      conversationsLimit: 1000000,
      cobrancaMonthlyLimit: 100000,
      reputacaoMonthlyLimit: 100000,
      gedStorageBytesLimit: 1000 * GB,
    };
  }

  const id = plan?.id || '';
  const professionalsLimit = plan?.professionalsLimit ?? (plan?.module === 'agenda' ? 1 : 5);
  const conversationsLimit = plan?.conversationsLimit ?? (plan?.module === 'atendimento' ? 500 : 2000);

  let cobrancaMonthlyLimit = 200;
  if (id === 'cobranca-start') cobrancaMonthlyLimit = 50;
  else if (id === 'cobranca-pro' || id === 'combo') cobrancaMonthlyLimit = 200;
  else if (id === 'cobranca-escala') cobrancaMonthlyLimit = 600;

  let reputacaoMonthlyLimit = 250;
  if (id === 'reputacao-start') reputacaoMonthlyLimit = 60;
  else if (id === 'reputacao-pro' || id === 'destrava') reputacaoMonthlyLimit = 250;
  else if (id === 'reputacao-escala') reputacaoMonthlyLimit = 750;

  let gedStorageBytesLimit = 100 * GB;
  if (id === 'ged-start') gedStorageBytesLimit = 20 * GB;
  else if (id === 'ged-pro') gedStorageBytesLimit = 100 * GB;
  else if (id === 'ged-escala') gedStorageBytesLimit = 300 * GB;

  return {
    professionalsLimit,
    conversationsLimit,
    cobrancaMonthlyLimit,
    reputacaoMonthlyLimit,
    gedStorageBytesLimit,
  };
}

export async function getOrganizationEntitlements(organizationId: string): Promise<OrgEntitlements | null> {
  const res = await query(
    `SELECT o.id, o.slug, o.category, o.plan, o.created_at, o.enabled_modules,
            EXISTS (
              SELECT 1 FROM public.agillex_checkout_intents i
              WHERE i.organization_id = o.id AND i.status = 'active'
            ) AS has_active_intent,
            EXISTS (
              SELECT 1 FROM public.leads l
              WHERE l.organization_id = o.id AND l.service_interest LIKE 'Assinatura Ativa - %'
            ) AS has_active_lead,
            EXISTS (
              SELECT 1 FROM public.leads l
              WHERE l.organization_id = o.id AND l.service_interest LIKE 'Trial 14 dias - %'
            ) AS has_trial_lead
     FROM public.organizations o
     WHERE o.id = $1::uuid
     LIMIT 1;`,
    [organizationId]
  );

  const row = res.rows[0];
  if (!row) return null;

  const isMaster = row.slug === 'alllogic';
  const isActiveSubscriber = isMaster || Boolean(row.has_active_intent) || Boolean(row.has_active_lead);

  const createdAt = row.created_at ? new Date(row.created_at) : new Date();
  const diffDays = Number.isNaN(createdAt.getTime())
    ? 0
    : (Date.now() - createdAt.getTime()) / (1000 * 60 * 60 * 24);
  const isTrialExpired = !isMaster && !isActiveSubscriber && diffDays >= 14;

  let trialEndsAt: string | null = null;
  if (!isMaster && !isActiveSubscriber && row.has_trial_lead && !Number.isNaN(createdAt.getTime())) {
    const end = new Date(createdAt.getTime() + 14 * 24 * 60 * 60 * 1000);
    trialEndsAt = end.toISOString();
  }

  const matchedPlan = matchPlanConfig(row.plan, row.category);
  let allowedModules: string[];

  if (isMaster) {
    allowedModules = [...ALL_MODULES];
  } else if (matchedPlan) {
    const fromPlan = getPlanIncludedModules(matchedPlan);
    const fromDb = Array.isArray(row.enabled_modules) ? row.enabled_modules.map((m: unknown) => String(m).toLowerCase().trim()) : [];
    allowedModules = Array.from(new Set([...fromPlan, ...fromDb])).filter((m) => ALL_MODULES.includes(m));
  } else if (Array.isArray(row.enabled_modules) && row.enabled_modules.length > 0) {
    allowedModules = Array.from(
      new Set<string>(row.enabled_modules.map((m: unknown) => String(m).toLowerCase().trim()))
    ).filter((m) => ALL_MODULES.includes(m));
  } else {
    allowedModules = ['agenda'];
  }

  if (allowedModules.includes('atendimento') && !allowedModules.includes('crm')) {
    allowedModules.push('crm');
  }

  return {
    organizationId: String(row.id),
    slug: String(row.slug),
    planName: String(row.plan || ''),
    category: String(row.category || ''),
    isMaster,
    isActiveSubscriber,
    isTrialExpired,
    trialEndsAt,
    allowedModules,
    quotas: resolvePlanQuotas(matchedPlan, isMaster),
  };
}

export async function assertPlanEntitlement(
  organizationId: string,
  requiredModule?: string
): Promise<OrgEntitlements> {
  const ent = await getOrganizationEntitlements(organizationId);
  if (!ent) {
    throw Object.assign(new Error('Organização não encontrada.'), { statusCode: 404 });
  }
  if (ent.isTrialExpired) {
    throw Object.assign(
      new Error('Seu período de testes de 14 dias expirou. Ative um plano para continuar usando este recurso.'),
      { statusCode: 403, expired: true }
    );
  }
  if (requiredModule && !ent.isMaster && !ent.allowedModules.includes(requiredModule)) {
    throw Object.assign(
      new Error(`O módulo '${requiredModule}' não está incluso no seu plano atual (${ent.planName || ent.category}). Faça upgrade para desbloquear.`),
      { statusCode: 403 }
    );
  }
  return ent;
}
