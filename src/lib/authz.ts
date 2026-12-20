/**
 * Helpers de autorização centralizada para rotas de API administrativa.
 *
 * Padroniza a forma como as rotas exigem sessão e organização, garantindo
 * isolamento multi-tenant e impedindo acesso cruzado entre organizações.
 */

import { NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { getSession } from '@/lib/session';
import { resolveOrganizationFromSession } from '@/lib/organization';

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

export interface OrganizationContext {
  organizationId: string;
  organizationSlug: string;
  userId: string;
  userRole: string;
}

/**
 * Erro de autorização com código de status HTTP associado.
 */
export class AuthError extends Error {
  public readonly statusCode: number;
  constructor(message: string, statusCode: number) {
    super(message);
    this.statusCode = statusCode;
    this.name = 'AuthError';
  }
}

function isAuthError(error: unknown): error is AuthError {
  return error instanceof AuthError;
}

/**
 * Exige sessão válida do usuário. Lança AuthError(401) quando não autenticado.
 */
export async function assertSession(
  req: CookieRequest
): Promise<SessionPayload> {
  const session = await getSession(req);
  if (!session) {
    throw new AuthError('Não autenticado', 401);
  }
  return session;
}

/**
 * Extrai o organizationId informado pelo cliente de uma requisição GET
 * (query params). Para POST, o corpo deve ser lido antes e o valor passado.
 */
export function extractOrgIdFromQuery(url: URL): string | null {
  return (
    url.searchParams.get('orgId') ??
    url.searchParams.get('org_id') ??
    url.searchParams.get('organizationId') ??
    null
  );
}

/**
 * Extrai o organizationId informado pelo cliente em um payload JSON.
 */
export function extractOrgIdFromBody(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const record = body as Record<string, unknown>;
  const raw = record.orgId ?? record.org_id ?? record.organizationId;
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : null;
}

/**
 * Exige sessão válida e resolve/valida a organização ativa do usuário.
 */
export async function assertSessionAndOrganization(
  req: CookieRequest,
  explicitOrgId?: string | null
): Promise<{ session: SessionPayload; org: OrganizationContext }> {
  const session = await assertSession(req);
  const org = await assertOrganization(session.userId, explicitOrgId);
  return { session, org };
}

/**
 * Resolve e valida a organização ativa do usuário.
 *
 * - Sem sessão: 401 (lançado por assertSession antes).
 * - Usuário não é membro de nenhuma organização: 403.
 * - Múltiplas organizações sem ID explícito: 403 (não escolhe a primeira).
 * - ID explícito que não pertence ao usuário: 403 (acesso cruzado bloqueado).
 *
 * Lança AuthError com status 403 em qualquer falha de autorização.
 */
export async function assertOrganization(
  userId: string,
  explicitOrgId?: string | null
): Promise<OrganizationContext> {
  if (!userId) {
    throw new AuthError('Usuário não identificado na sessão', 401);
  }

  const org = await resolveOrganizationFromSession(userId, explicitOrgId ?? undefined);
  if (!org) {
    if (explicitOrgId) {
      throw new AuthError(
        'Você não é membro da organização informada',
        403
      );
    }
    const membershipsCount = await countUserMemberships(userId);
    if (membershipsCount === 0) {
      throw new AuthError(
        'Usuário não é membro de nenhuma organização',
        403
      );
    }
    throw new AuthError(
      'Informe a organização desejada (o usuário possui múltiplos workspaces)',
      403
    );
  }

  return org;
}

async function countUserMemberships(userId: string): Promise<number> {
  const res = await query(
    `SELECT COUNT(*) AS total FROM public.organization_members WHERE user_id = $1`,
    [userId]
  );
  return Number(res.rows[0]?.total ?? 0);
}

/**
 * Envelope de resposta de erro padronizado para falhas de autorização.
 */
export function authErrorResponse(error: unknown): NextResponse {
  if (isAuthError(error)) {
    return NextResponse.json(
      { error: error.message },
      { status: error.statusCode }
    );
  }
  return NextResponse.json(
    { error: 'Erro interno de autorização' },
    { status: 500 }
  );
}
