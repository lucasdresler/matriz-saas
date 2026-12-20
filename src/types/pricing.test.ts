import { describe, expect, it } from 'vitest';
import { getPlanIncludedModules, getPlanPrice, SAAS_PLANS } from './pricing';

const expectedPrices = [
  ['combo', 249.90, 199.90, 2398.80],
  ['agenda_inicial', 49.90, 39.90, 478.80],
  ['agenda_intermediario', 99.90, 79.90, 958.80],
  ['agenda_avancado', 169.90, 139.90, 1678.80],
  ['starter', 99.90, 79.90, 958.80],
  ['pro', 179.90, 149.90, 1798.80],
  ['atende-combo', 249.90, 199.90, 2398.80],
  ['cobranca-start', 49.90, 39.90, 479.00],
  ['cobranca-pro', 89.90, 71.90, 863.00],
  ['cobranca-escala', 149.90, 119.90, 1439.00],
  ['reputacao-start', 49.90, 39.90, 479.00],
  ['reputacao-pro', 89.90, 71.90, 863.00],
  ['reputacao-escala', 149.90, 119.90, 1439.00],
  ['ged-start', 49.90, 39.90, 479.00],
  ['ged-pro', 89.90, 71.90, 863.00],
  ['ged-escala', 149.90, 119.90, 1439.00],
] as const;

describe('Agillex commercial pricing matrix', () => {
  it.each(expectedPrices)('%s uses the approved monthly and annual values', (id, monthly, annualMonthly, annualTotal) => {
    const plan = SAAS_PLANS[id];
    expect(plan).toBeDefined();
    expect(plan.priceMonthly).toBe(monthly);
    expect(plan.priceYearlyMonthly).toBe(annualMonthly);
    expect(plan.annualTotal).toBe(annualTotal);
    expect(getPlanPrice(plan, 'monthly')).toBe(monthly);
    expect(getPlanPrice(plan, 'yearly')).toBe(annualTotal);
  });

  it('keeps the legacy Atende Start plan ID while displaying the approved name', () => {
    expect(SAAS_PLANS.starter.name).toBe('Atende Start');
  });

  it('makes Atende Combo a selectable Atende plan and includes Agenda, Atende and CRM', () => {
    const plan = SAAS_PLANS['atende-combo'];
    expect(plan.module).toBe('atendimento');
    expect(plan.name).toBe('Atende Combo');
    expect(getPlanIncludedModules(plan)).toEqual(['agenda', 'atendimento', 'crm']);
  });

  it('preserves the complete Hub combo module set', () => {
    expect(getPlanIncludedModules(SAAS_PLANS.combo)).toEqual([
      'agenda', 'atendimento', 'crm', 'cobranca', 'reputacao', 'ged',
    ]);
  });
});
