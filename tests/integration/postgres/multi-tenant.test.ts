import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Pool } from 'pg';
import { pool, dbName, connectionValidated } from '/tests/integration/postgres/setup.integration';
import { query } from '@/lib/db';

describe('PostgreSQL Integration — Multi-Tenant Isolamento', () => {
  beforeAll(async () => {
    if (!connectionValidated) {
      throw new Error('Conexão não validada - DATABASE_URL inválida');
    }
    await pool!.query('BEGIN');
  });

  beforeEach(async () => {
    // Clean up any test data from previous runs
    await pool!.query('DELETE FROM public.organization_members');
    await pool!.query('DELETE FROM auth.users');
    await pool!.query('DELETE FROM public.organizations');
    await pool!.query('DELETE FROM public.leads');
  });

  describe('Organizações', () => {
    it('deve criar duas organizações com IDs únicos', async () => {
      const org1Id = '00000000-0000-0000-0000-000000000001';
      const org2Id = '00000000-0000-0000-0000-000000000002';

      await pool!.query(
        `INSERT INTO public.organizations (id, name, slug, plan)
         VALUES ($1, 'Clínica Teste', 'clinica-teste', 'Starter'),
                ($2, 'Salão Teste', 'salao-teste', 'Starter')`,
        [org1Id, org2Id]
      );

      const { rows: orgs } = await pool!.query(
        'SELECT id, name, slug, plan FROM public.organizations WHERE id IN ($1, $2)',
        [org1Id, org2Id]
      );

      expect(orgs).toHaveLength(2);
      expect(orgs.some(o => o.slug === 'clinica-teste')).toBe(true);
      expect(orgs.some(o => o.slug === 'salao-teste')).toBe(true);
    });

    it('deve isolar queries por organization_id', async () => {
      const orgId = '00000000-0000-0000-0000-000000000003';

      await pool!.query(
        `INSERT INTO public.organizations (id, name, slug, plan)
         VALUES ($1, 'Org Isolada', 'org-isolada', 'Starter')`,
        [orgId]
      );

      // Inserir lead da organização 1
      const org1Id = '00000000-0000-0000-0000-000000000001';
      await pool!.query(
        `INSERT INTO public.organizations (id, name, slug, plan)
         VALUES ($1, 'Org Teste', 'org-teste', 'Starter')`,
        [org1Id]
      );
      await pool!.query(
        `INSERT INTO public.leads (id, organization_id, name, phone, status)
         VALUES (gen_random_uuid(), $1, 'Lead Org1', '5511988887777', 'novo')`,
        [org1Id]
      );

      // Verificar que a org1 só vê seus leads
      const { rows: org1Leads } = await pool!.query(
        `SELECT id, name, organization_id FROM public.leads WHERE organization_id = $1`,
        [org1Id]
      );
      expect(org1Leads).toHaveLength(1);
      expect(org1Leads[0].name).toBe('Lead Org1');

      // Verificar que todos os leads no banco
      const { rows: allLeads } = await pool!.query(
        `SELECT id, name, organization_id FROM public.leads`
      );
      expect(allLeads).toHaveLength(1);
    });

    it('deve rejeitar organization_id inexistente em leads', async () => {
      // Criar organização válida primeiro
      const validOrgId = '00000000-0000-0000-0000-000000000001';
      await pool!.query(
        `INSERT INTO public.organizations (id, name, slug, plan)
         VALUES ($1, 'Org Valida', 'org-valida', 'Starter')`,
        [validOrgId]
      );

      // Inserir lead com organization_id inexistente deve falhar por FK constraint
      try {
        await pool!.query(
          `INSERT INTO public.leads (id, organization_id, name, phone, status)
           VALUES (gen_random_uuid(), '00000000-0000-0000-0000-000000000999', 'Lead Fantasma', '5511999999999', 'novo')`
        );
        expect(true).toBe(false); // Should not reach here
      } catch (err) {
        expect((err as { code: string }).code).toBe('23503');
      }
    });
  });

  describe('Isolamento de Consultas', () => {
    it('deve garantir que organization A não acessa registros da organization B', async () => {
      const orgAId = '00000000-0000-0000-0000-000000000010';
      const orgBId = '00000000-0000-0000-0000-000000000011';

      await pool!.query(
        `INSERT INTO public.organizations (id, name, slug, plan)
         VALUES ($1, 'Org A', 'orga', 'Starter'),
                ($2, 'Org B', 'orgb', 'Starter')`,
        [orgAId, orgBId]
      );

      // Criar leads para ambas organizações
      await pool!.query(
        `INSERT INTO public.leads (id, organization_id, name, phone, status)
         VALUES (gen_random_uuid(), $1, 'Lead A1', '5511111111111', 'novo')`,
        [orgAId]
      );

      await pool!.query(
        `INSERT INTO public.leads (id, organization_id, name, phone, status)
         VALUES (gen_random_uuid(), $1, 'Lead B1', '5511222222222', 'novo')`,
        [orgBId]
      );

      // Org A só deve acessar seus próprios leads
      const { rows: leadsA } = await pool!.query(
        `SELECT id, name, organization_id FROM public.leads WHERE organization_id = $1`,
        [orgAId]
      );
      expect(leadsA).toHaveLength(1);
      expect(leadsA[0].name).toBe('Lead A1');

      // Org B só deve acessar seus próprios leads
      const { rows: leadsB } = await pool!.query(
        `SELECT id, name, organization_id FROM public.leads WHERE organization_id = $1`,
        [orgBId]
      );
      expect(leadsB).toHaveLength(1);
      expect(leadsB[0].name).toBe('Lead B1');
    });
  });
});