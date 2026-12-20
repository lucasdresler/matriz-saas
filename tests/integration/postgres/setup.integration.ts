import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';

let pool: Pool | null = null;
let dbName = '';
let connectionValidated = false;

beforeAll(async () => {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      'DATABASE_URL não definida para testes de integração. '
      + 'Defina a variável de ambiente com a string de conexão do banco de homologacao_db.\n'
      + 'Exemplo: postgresql://homol_admin:senha@host:5432/homologacao_db'
    );
  }

  // Validate that we're connecting to the homologation database
  const configuredDatabase = (() => {
    try {
      return decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, ''));
    } catch {
      return '';
    }
  })();

  // Permite bancos isolados com prefixo homologacao_db_ (clones de teste),
  // mas rejeita qualquer banco que não seja explicitamente de homologação.
  if (!/^homologacao_db(?:_|$)/.test(configuredDatabase)) {
    throw new Error(
      `Banco de dados configurado ("${configuredDatabase || 'inválido'}") não é homologação. ` +
      'Testes de integração exigem homologacao_db ou um clone com prefixo homologacao_db_.'
    );
  }

  pool = new Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
  });

  try {
    await pool.query('SELECT 1');
    const res = await pool.query('SELECT current_database() AS database_name');
    dbName = res.rows[0].database_name;
    connectionValidated = true;
    console.log(`Conexão estabelecida com banco: ${dbName}`);
  } catch (err) {
    console.error('Erro ao conectar ao banco:', err);
    pool = null;
    throw new Error(
      `Não foi possível conectar ao banco de dados. `+
      'Verifique a DATABASE_URL e certifique-se de que o PostgreSQL homologacao_db está acessível.'
    );
  }
});

afterAll(async () => {
  if (pool) {
    try {
      await pool.query('ROLLBACK');
    } catch {
      // Ignora falha de rollback quando a transacao ja esta encerrada
    }
    await pool.end();
  }
});

export { pool, dbName, connectionValidated };