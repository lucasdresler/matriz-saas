import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Pool } from 'pg';
import { pool, dbName, connectionValidated } from '/tests/integration/postgres/setup.integration';
import { query } from '@/lib/db';

describe('PostgreSQL Integration — Checkout e Integridade Financeira', () => {
  beforeAll(async () => {
    if (!connectionValidated) {
      throw new Error('Conexão não validada - DATABASE_URL inválida');
    }
    await pool!.query('BEGIN');
  });

  beforeEach(async () => {
    // Clean up all test data between tests
    await pool!.query('DELETE FROM public.agillex_checkout_intents');
    await pool!.query('DELETE FROM public.organizations');
    await pool!.query('DELETE FROM public.leads');
    await pool!.query('DELETE FROM auth.users');
  });

  describe('Checkout Intents', () => {
    it('deve inserir checkout intent com organization_id', async () => {
      const orgId = '00000000-0000-0000-0000-000000000001';
      const userId = '00000000-0000-0000-0000-000000000003';

      await pool!.query(
        `INSERT INTO public.organizations (id, name, slug, plan)
         VALUES ($1, 'Clínica Teste', 'clinica-teste', 'Starter')`,
        [orgId]
      );

      await pool!.query(
        `INSERT INTO auth.users (id, email, password_hash, name, role)
         VALUES ($1, 'test@exemplo.com', 'hash-senha-test', 'Test User', 'owner')`,
        [userId]
      );

      const intentId = '00000000-0000-0000-0000-000000000002';

      await pool!.query(
        `INSERT INTO public.agillex_checkout_intents
         (id, organization_id, user_id, asaas_customer_id, asaas_subscription_id, plan_id, billing_cycle, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [intentId, orgId, userId, 'cust_123', '', 'plan_starter', 'monthly', 'creating']
      );

      const { rows } = await pool!.query(
        'SELECT id, organization_id, status, billing_cycle FROM public.agillex_checkout_intents WHERE id = $1',
        [intentId]
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].organization_id).toBe(orgId);
      expect(rows[0].status).toBe('creating');
      expect(rows[0].billing_cycle).toBe('monthly');
    });

    it('deve inserir checkout intent com organization_id e user_id', async () => {
      const orgId = '00000000-0000-0000-0000-000000000001';
      const userId = '00000000-0000-0000-0000-000000000003';

      await pool!.query(
        `INSERT INTO public.organizations (id, name, slug, plan)
         VALUES ($1, 'Clínica Teste', 'clinica-teste', 'Starter')`,
        [orgId]
      );

      await pool!.query(
        `INSERT INTO auth.users (id, email, password_hash, name, role)
         VALUES ($1, 'test@exemplo.com', 'hash-senha-test', 'Test User', 'owner')`,
        [userId]
      );

      const intentId = '00000000-0000-0000-0000-000000000002';

      await pool!.query(
        `INSERT INTO public.agillex_checkout_intents
         (id, organization_id, user_id, asaas_customer_id, asaas_subscription_id, plan_id, billing_cycle, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [intentId, orgId, userId, 'cust_123', '', 'plan_starter', 'monthly', 'creating']
      );

      const { rows } = await pool!.query(
        'SELECT id, organization_id, user_id, status, billing_cycle FROM public.agillex_checkout_intents WHERE id = $1',
        [intentId]
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].organization_id).toBe(orgId);
      expect(rows[0].user_id).toBe(userId);
      expect(rows[0].status).toBe('creating');
    });

    it('deve inserir checkout intent com status creating e verificar count', async () => {
      const orgId = '00000000-0000-0000-0000-000000000001';
      const userId = '00000000-0000-0000-0000-000000000002';

      await pool!.query(
        `INSERT INTO public.organizations (id, name, slug, plan)
         VALUES ($1, 'Clínica Teste', 'clinica-teste', 'Starter')`,
        [orgId]
      );

      await pool!.query(
        `INSERT INTO auth.users (id, email, password_hash, name, role)
         VALUES ($1, 'test@exemplo.com', 'hash-senha-test', 'Test User', 'owner')`,
        [userId]
      );

      // Inserir checkout intent com status creating
      await pool!.query(
        `INSERT INTO public.agillex_checkout_intents
         (id, organization_id, user_id, asaas_customer_id, plan_id, billing_cycle, status)
         VALUES (gen_random_uuid(), $1, $2, 'cust_1', 'plan_starter', 'monthly', 'creating')`,
        [orgId, userId]
      );

      // Verificar que exatamente 1 registro foi inserido com status creating/pending
      const result = await pool!.query(
        `SELECT count(*) FROM public.agillex_checkout_intents WHERE organization_id = $1 AND status IN ('creating', 'pending')`,
        [orgId]
      );
      expect(Number(result.rows[0].count)).toBe(1);
    });
  });

  describe('Integridade Relacional', () => {
    it('deve manter constraints deForeign key ao deletar organização', async () => {
      const orgId = '00000000-0000-0000-0000-000000000001';
      const userId = '00000000-0000-0000-0000-000000000003';

      await pool!.query(
        `INSERT INTO public.organizations (id, name, slug, plan)
         VALUES ($1, 'Clínica Teste', 'clinica-teste', 'Starter')`,
        [orgId]
      );

      await pool!.query(
        `INSERT INTO auth.users (id, email, password_hash, name, role)
         VALUES ($1, 'test@exemplo.com', 'hash-senha-test', 'Test User', 'owner')`,
        [userId]
      );

      // Criar leads que referenciam a organização
      await pool!.query(
        `INSERT INTO public.leads (id, organization_id, name, phone, status)
         VALUES (gen_random_uuid(), $1, 'Lead Teste', '5511999999999', 'novo')`,
        [orgId]
      );

      // Deletar organização - deve cascatar e deletar leads
      await pool!.query('DELETE FROM public.organizations WHERE id = $1', [orgId]);

      // Verificar que os leads foram deletados em cascata (ON DELETE CASCADE)
      const { rows } = await pool!.query(
        'SELECT count(*) AS count FROM public.leads WHERE organization_id = $1',
        [orgId]
      );
      expect(Number(rows[0].count)).toBe(0);
    });
  });
});