/**
 * Gerenciamento centralizado de sessão de usuário.
 *
 * Valida o token de sessão assinado (HMAC-SHA256) armazenado no cookie
 * `agillex_session`. É a única fonte de verdade para saber se um usuário
 * está autenticado e quem ele é.
 */

import {
  verifySessionToken,
  SESSION_COOKIE_NAME,
} from '@/lib/auth';

export interface SessionPayload {
  userId: string;
  email: string;
  name?: string;
  role?: string;
}

/**
 * Objeto de requisição mínimo que expõe cookies (compatível com NextRequest).
 */
interface CookieRequest {
  cookies: { get: (name: string) => { value?: string } | undefined };
}

/**
 * Extrai e valida a sessão a partir de um objeto compatível com NextRequest
 * (que exponha `cookies.get(nome)?.value`).
 *
 * Retorna o payload decodificado ou null quando não há cookie, o token é
 * inválido, expirado ou não pode ser verificado.
 */
export async function getSession(
  req: CookieRequest
): Promise<SessionPayload | null> {
  const cookie = req.cookies.get(SESSION_COOKIE_NAME);
  const token = cookie?.value;
  if (!token || typeof token !== 'string') {
    return null;
  }

  const payload = await verifySessionToken(token);
  if (!payload) {
    return null;
  }

  if (typeof payload.userId !== 'string' || typeof payload.email !== 'string') {
    return null;
  }

  return {
    userId: payload.userId,
    email: payload.email,
    name: typeof payload.name === 'string' ? payload.name : undefined,
    role: typeof payload.role === 'string' ? payload.role : undefined,
  };
}
