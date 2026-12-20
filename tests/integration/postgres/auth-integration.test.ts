import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Pool } from 'pg';
import { pool, dbName, connectionValidated } from '/tests/integration/postgres/setup.integration';
import { query } from '@/lib/db';

describe('PostgreSQL Integration — Autenticação e Usuários', () => {
  beforeAll(async () => {
    if (!connectionValidated) {
      throw new Error('Conexão não validada - DATABASE_URL inválida');
    }
    await pool!.query('BEGIN');
  });

  beforeEach(async () => {
    // Clean up users between tests
    await pool!.query('DELETE FROM public.organization_members');
    await pool!.query('DELETE FROM auth.users');
    await pool!.query('DELETE FROM public.organizations');
  });

  describe('Usuários Auth', () => {
    it('deve inserir usuário com hash de senha', async () => {
      const userId = '00000000-0000-0000-0000-000000000001';

      await pool!.query(
        `INSERT INTO auth.users (id, email, password_hash, name, role)
         VALUES ($1, 'test@exemplo.com', 'hash-senha-test', 'Test User', 'owner')`,
        [userId]
      );

      const { rows } = await pool!.query(
        'SELECT id, email, password_hash, name, role FROM auth.users WHERE id = $1',
        [userId]
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].email).toBe('test@exemplo.com');
      expect(rows[0].role).toBe('owner');
      expect(rows[0].password_hash).toBe('hash-senha-test');
    });

    it('deve relacionar usuário com organização', async () => {
      const userId = '00000000-0000-0000-0000-000000000001';
      const orgId = '00000000-0000-0000-0000-000000000002';

      await pool!.query(
        `INSERT INTO public.organizations (id, name, slug, plan)
         VALUES ($1, 'Clínica Teste', 'clinica-teste', 'Starter')`,
        [orgId]
      );

      await pool!.query(
        `INSERT INTO auth.users (id, email, password_hash, name, role)
         VALUES ($1, 'test2@exemplo.com', 'hash2', 'Test User 2', 'owner')`,
        [userId]
      );

      await pool!.query(
        `INSERT INTO public.organization_members (id, organization_id, user_id, role)
         VALUES (gen_random_uuid(), $1, $2, 'owner')`,
        [orgId, userId]
      );

      const { rows } = await pool!.query(
        `SELECT om.role, o.slug
         FROM public.organization_members om
         JOIN public.organizations o ON o.id = om.organization_id
         WHERE om.user_id = $1`,
        [userId]
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].role).toBe('owner');
      expect(rows[0].slug).toBe('clinica-teste');
    });
  });
});