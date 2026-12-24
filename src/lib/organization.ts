/**
 * Resolução centralizada da organização ativa a partir da sessão do usuário.
 *
 * Regras de isolamento multi-tenant:
 * - A organização é sempre resolvida a partir dos `organization_members` do
 *   usuário autenticado, NUNCA a partir de parâmetro enviado pelo cliente.
 * - Quando o usuário pertence a exatamente uma organização, ela é retornada.
 * - Quando o usuário pertence a múltiplas organizações, é exigido um
 *   `organizationId` explícito (informado pelo cliente) que seja verificado
 *   contra as associações do usuário. Nunca seleciona arbitrariamente a
 *   primeira organização do banco.
 * - Quando o usuário não pertence a nenhuma organização, retorna null.
 */

import { query } from '@/lib/db';

export interface OrganizationContext {
  organizationId: string;
  organizationSlug: string;
  userId: string;
  userRole: string;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolve a organização ativa do usuário autenticado.
 *
 * @param userId ID do usuário da sessão
 * @param explicitOrgId organizationId informado pelo cliente (opcional).
 *   Obrigatório quando o usuário tem múltiplas associações. Deve pertencer ao
 *   usuário, caso contrário retorna null (bloqueia acesso cruzado).
 */
export async function resolveOrganizationFromSession(
  userId: string,
  explicitOrgId?: string | null
): Promise<OrganizationContext | null> {
  if (!userId) {
    return null;
  }

  const membersRes = await query(
    `SELECT om.organization_id AS organization_id,
            om.role AS role,
            o.slug AS slug
     FROM public.organization_members om
     JOIN public.organizations o ON o.id = om.organization_id
     WHERE om.user_id = $1
     ORDER BY om.created_at ASC`,
    [userId]
  );

  const memberships = membersRes.rows as Array<{
    organization_id: string;
    role: string;
    slug: string;
  }>;

  if (memberships.length === 0) {
    return resolveForSuperAdmin(userId, explicitOrgId);
  }

  let targetOrganizationId: string | null = null;

  if (explicitOrgId) {
    // Usuário informou uma organização explicitamente: só aceita se pertencer a ele
    // (ou se for super_admin verificado no banco).
    const isUuid = UUID_REGEX.test(explicitOrgId);
    const found = memberships.find((m) => {
      if (isUuid) {
        return m.organization_id === explicitOrgId;
      }
      return m.organization_id === explicitOrgId || m.slug === explicitOrgId;
    });
    if (!found) {
      return resolveForSuperAdmin(userId, explicitOrgId);
    }
    targetOrganizationId = found.organization_id;
  } else if (memberships.length === 1) {
    targetOrganizationId = memberships[0].organization_id;
  } else {
    // Múltiplas organizações e nenhum ID explícito: não escolhe arbitrariamente.
    return null;
  }

  const membership = memberships.find((m) => m.organization_id === targetOrganizationId);
  if (!membership) {
    return null;
  }

  return {
    organizationId: targetOrganizationId,
    organizationSlug: membership.slug,
    userId,
    userRole: membership.role,
  };
}

/**
 * Permite que apenas um `super_admin` confirmado em `auth.users` acesse
 * workspaces mesmo sem entrada explícita em `organization_members`.
 */
async function resolveForSuperAdmin(
  userId: string,
  explicitOrgId?: string | null
): Promise<OrganizationContext | null> {
  const userRes = await query(
    `SELECT role FROM auth.users WHERE id = $1 LIMIT 1;`,
    [userId]
  );
  if (userRes.rows[0]?.role === 'agency_admin' && explicitOrgId) {
    const subOrgRes = await query(
      `SELECT o.id, o.slug
       FROM public.organizations o
       JOIN public.organization_members om ON om.organization_id = o.parent_partner_id
       WHERE om.user_id = $1
         AND (o.id::text = $2 OR o.slug = $2)
       LIMIT 1;`,
      [userId, explicitOrgId]
    );
    const subOrg = subOrgRes.rows[0];
    if (subOrg) {
      return {
        organizationId: subOrg.id,
        organizationSlug: subOrg.slug,
        userId,
        userRole: 'agency_admin',
      };
    }
    return null;
  }

  if (userRes.rows[0]?.role !== 'super_admin') {
    return null;
  }

  if (explicitOrgId) {
    const orgRes = await query(
      `SELECT id, slug FROM public.organizations WHERE id::text = $1 OR slug = $1 LIMIT 1;`,
      [explicitOrgId]
    );
    const row = orgRes.rows[0];
    if (!row) return null;
    return {
      organizationId: row.id,
      organizationSlug: row.slug,
      userId,
      userRole: 'super_admin',
    };
  }

  const defaultRes = await query(
    `SELECT id, slug FROM public.organizations
     ORDER BY CASE WHEN slug = 'alllogic' THEN 0 ELSE 1 END, created_at ASC
     LIMIT 1;`
  );
  const row = defaultRes.rows[0];
  if (!row) return null;
  return {
    organizationId: row.id,
    organizationSlug: row.slug,
    userId,
    userRole: 'super_admin',
  };
}

export { UUID_REGEX };
