import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { pool, dbName, connectionValidated } from '/tests/integration/postgres/setup.integration';

describe('PostgreSQL Integration — Conexão Real', () => {
  beforeAll(async () => {
    if (!connectionValidated) {
      throw new Error('Conexão não validada - DATABASE_URL inválida');
    }
    await pool!.query('BEGIN');
  });

  describe('Conexão', () => {
    it('deve conectar ao banco de dados especificado', async () => {
      expect(dbName).toMatch(/^homologacao_db(?:_|$)/);
    });

    it('deve executar uma query simples', async () => {
      const result = await pool!.query('SELECT current_database() AS database_name');
      expect(result.rows[0].database_name).toMatch(/^homologacao_db(?:_|$)/);
    });

    it('deve listar tabelas do esquema public', async () => {
      const { rows } = await pool!.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'"
      );
      const tableNames = new Set(rows.map((row) => row.table_name));
      for (const requiredTable of [
        'organizations',
        'agillex_checkout_intents',
        'hosting_accounts',
        'affiliate_payment_refs',
        'asaas_webhook_outbox',
      ]) {
        expect(tableNames.has(requiredTable), `Tabela obrigatória ausente: ${requiredTable}`).toBe(true);
      }
      expect(rows.length).toBeGreaterThanOrEqual(25);
    });

    it('deve listar índices', async () => {
      const { rows } = await pool!.query(
        "SELECT indexname, tablename FROM pg_indexes WHERE schemaname = 'public' ORDER BY tablename, indexname"
      );
      const indexNames = new Set(rows.map((row) => row.indexname));
      for (const requiredIndex of [
        'idx_agillex_checkout_intents_one_pending_per_org',
        'idx_hosting_accounts_domain_unique',
        'idx_affiliate_payment_refs_payment',
        'idx_affiliate_payment_refs_subscription',
        'idx_affiliate_payment_refs_code',
      ]) {
        expect(indexNames.has(requiredIndex), `Índice obrigatório ausente: ${requiredIndex}`).toBe(true);
      }
      expect(rows.length).toBeGreaterThanOrEqual(60);
    });
  });
});