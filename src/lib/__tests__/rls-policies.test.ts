import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '../../../');
const schema = readFileSync(resolve(ROOT, 'supabase/schema.sql'), 'utf8');

const TABLES_ORG = [
  'organizations',
  'leads',
  'chat_messages',
  'appointments',
  'services',
  'knowledge_docs',
  'ai_configurations',
  'professionals',
  'service_packages',
  'products',
  'product_sales',
  'debt_records',
  'debt_payments',
  'commissions',
  'agillex_checkout_intents',
  'hosting_accounts',
  'evolution_api_instances',
];

const TABLES_INTERNOS = [
  'n8n_api_credentials',
  'asaas_webhook_events',
  'asaas_webhook_outbox',
  'whatsapp_webhook_events',
  'affiliate_payment_refs',
];

describe('V1 — Politicas RLS em todas as tabelas do schema public', () => {
  it('habilita RLS em toda tabela multi-tenant com organization_id', () => {
    for (const table of TABLES_ORG) {
      expect(schema).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`);
    }
  });

  it('habilita RLS em tabelas associativas e internas (fail-closed, sem politica de usuario)', () => {
    for (const table of [...TABLES_INTERNOS, 'organization_members', 'professional_availability', 'professional_services']) {
      expect(schema).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`);
    }
  });

  it('total de tabelas com RLS habilitado bate com o esperado (auditoria do schema public)', () => {
    const enableCount = (schema.match(/ALTER TABLE public\.\w+ ENABLE ROW LEVEL SECURITY;/g) || []).length;
    expect(enableCount).toBe(TABLES_ORG.length + TABLES_INTERNOS.length + 3); // + organization_members, professional_availability, professional_services
  });

  it('cria politica de isolamento por organizacao com USING e WITH CHECK (org_visible)', () => {
    expect(schema).toContain('CREATE POLICY "rls_org_isolation"');
    expect(schema).toContain('USING (public.org_visible(organization_id))');
    expect(schema).toContain('WITH CHECK (public.org_visible(organization_id))');
  });

  it('politica de organizacao_membros le as proprie associacoes sem recursao', () => {
    expect(schema).toContain('CREATE POLICY "rls_members_own"');
    expect(schema).toContain('USING (user_id = auth.uid()');
  });

  it('politicas para tabelas vinculadas indiretamente (profissional/servico)', () => {
    expect(schema).toContain('CREATE POLICY "rls_professional_availability"');
    expect(schema).toContain('CREATE POLICY "rls_professional_services"');
  });

  it('nao existe liberacao generica USING (true) ou WITH CHECK (true)', () => {
    expect(schema).not.toMatch(/USING\s*\(\s*true\s*\)/i);
    expect(schema).not.toMatch(/WITH CHECK\s*\(\s*true\s*\)/i);
  });

  it('tabelas internas nao possuem politica de usuario (acesso direto negado)', () => {
    for (const table of TABLES_INTERNOS) {
      expect(schema).not.toContain(`CREATE POLICY" ON public.${table}`);
      expect(schema).not.toContain(`CREATE POLICY " ON public.${table}`);
    }
  });

  it('identidade da sessao resolve via auth.uid() sobre app.current_user_email (backend, nunca cliente)', () => {
    expect(schema).toContain("current_setting('app.current_user_email', true)");
    expect(schema).toContain("WHERE u.id = auth.uid() AND u.role = 'super_admin'");
    expect(schema).toContain('CREATE OR REPLACE FUNCTION public.org_visible');
  });
});
