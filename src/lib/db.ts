import { Pool, type PoolClient } from 'pg';
import { requireEnv } from '@/lib/env';

let pool: Pool | null = null;

/**
 * Contexto de usuario estabelecido a partir de uma sessao autenticada e
 * validada no servidor. NUNCA deve ser preenchido com valores recebidos
 * diretamente do cliente (ex.: corpo, query params ou headers da requisicao).
 * A identidade vem do cookie de sessao ja verificado por getSession().
 */
export interface DbUserContext {
  userId: string;
  userEmail: string;
}

function getDbPool(): Pool {
  if (!pool) {
    const connectionString = requireEnv('DATABASE_URL');
    pool = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });
  }
  return pool;
}

/**
 * Define o contexto do usuario no cliente PostgreSQL da transacao atual.
 *
 * Usa set_config(..., true) para que o ajuste seja LOCAL DA TRANSACAO:
 * e revertido automaticamente em COMMIT/ROLLBACK, impedindo reutilizacao
 * indevida do contexto entre requisicoes que reutilizam o mesmo client do pool.
 *
 * Somente estabelecido pelo backend a partir de sessao validada (never from client input).
 */
export async function setAppUserContext(
  client: PoolClient,
  ctx: DbUserContext
): Promise<void> {
  await client.query(
    `SELECT set_config('app.current_user_email', $1, true),
            set_config('app.current_user_id', $2, true)`,
    [ctx.userEmail, ctx.userId]
  );
}

/**
 * Remove o contexto de usuario da transacao atual (defensivo: garante que
 * nenhum identificador de usuario persista no client apos o uso).
 */
export async function resetAppUserContext(client: PoolClient): Promise<void> {
  try {
    await client.query(
      `SELECT set_config('app.current_user_email', '', true),
              set_config('app.current_user_id', '', true)`
    );
  } catch {
    // Nao falha a operacao por tentativa de limpeza de contexto.
  }
}

/**
 * Executa uma consulta unica com contexto de usuario opcional.
 *
 * Quando o contexto e informado, a consulta roda em sua propria transacao
 * com o contexto definido localmente (BEGIN ... COMMIT). Consultas sem
 * contexto nao definem app.current_user_* (mantido para operacoes internas
 * autorizadas que conectam como proprietario do banco).
 */
export async function query(
  text: string,
  params?: unknown[],
  context?: DbUserContext | string
) {
  const p = getDbPool();
  const resolved: DbUserContext | null = resolveContext(context);
  if (!resolved) {
    return p.query(text, params ?? undefined);
  }

  const client = await p.connect();
  try {
    await client.query('BEGIN');
    await setAppUserContext(client, resolved);
    const result = await client.query(text, params ?? undefined);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('[Database] Falha ao reverter transacao:', rollbackError);
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function withTransaction<T>(
  work: (client: PoolClient) => Promise<T>,
  context?: DbUserContext | string
): Promise<T> {
  const p = getDbPool();
  const client = await p.connect();
  try {
    await client.query('BEGIN');
    const resolved = resolveContext(context);
    if (resolved) {
      await setAppUserContext(client, resolved);
    }
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('[Database] Falha ao reverter transacao:', rollbackError);
    }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Resolve o contexto de usuario aceitando o formato legado (string = userEmail)
 * ou o formato atual (DbUserContext). Retorna null quando nao houver contexto.
 * Valores vazios sao ignorados: nao estabelece contexto com dados ausentes.
 */
function resolveContext(context?: DbUserContext | string): DbUserContext | null {
  if (!context) return null;
  if (typeof context === 'string') {
    return context.trim().length > 0 ? { userId: '', userEmail: context.trim() } : null;
  }
  if (!context.userEmail && !context.userId) return null;
  return {
    userId: context.userId,
    userEmail: context.userEmail ?? '',
  };
}

export { getDbPool };
