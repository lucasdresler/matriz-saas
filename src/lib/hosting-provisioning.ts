/**
 * Orquestracao de persistencia e recuperacao do provisionamento de hospedagem WHM.
 *
 * Garante que um registro de hospedagem so e considerado concluido (status 'active')
 * apos a confirmacao real do WHM e a persistencia do resultado no banco de dados.
 * Nunca marca como concluido antes dessas duas condicoes.
 *
 * Principais garantias:
 * - Registro previo da intencao de provisionamento (status 'pending') associada a
 *   organizacao e referencia de pagamento/assinatura Asaas.
 * - Persistencia do resultado do WHM (usuario, pacote, IP, cPanel URL) somente
 *   apos sucesso confirmado.
 * - Idempotencia no Hub: reintentos para o mesmo dominio/assinatura nao duplicam
 *   contas nem chamam o WHM desnecessariamente.
 * - Tratamento de falhas parciais: WHM cria conta mas banco falha -> registro
 *   permanece 'pending'/'failed' e e recuperavel.
 * - Recuperacao por outbox/worker: registros 'pending' e 'failed' sao retomaveis.
 *
 * A senha temporaria da conta cPanel NAO e persistida nesta tabela.
 */

import { query } from '@/lib/db';
import crypto from 'crypto';

export type HostingStatus = 'pending' | 'active' | 'failed';

export interface HostingAccountRow {
  id: string;
  organization_id: string;
  asaas_subscription_id: string;
  domain: string;
  username: string | null;
  package: string | null;
  server_ip: string | null;
  cpanel_url: string | null;
  status: HostingStatus;
  last_error: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface RegisterIntentInput {
  organizationId: string;
  asaasSubscriptionId: string;
  domain: string;
}

export interface MarkProvisionedInput {
  hostingAccountId: string;
  domain: string;
  username: string;
  package: string;
  serverIp: string;
  cpanelUrl: string;
}

export interface MarkFailedInput {
  hostingAccountId: string;
  domain: string;
  errorCategory: string;
}

export interface ResolveOrganizationInput {
  name: string;
  email: string;
  phone: string;
  cpfCnpj: string;
  companyName?: string;
}

function slugify(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '')
    .slice(0, 60) || 'cliente';
}

async function uniqueSlug(base: string): Promise<string> {
  let slug = base;
  let attempts = 0;
  while (attempts < 10) {
    const check = await query('SELECT id FROM public.organizations WHERE slug = $1 LIMIT 1;', [slug]);
    if (!check.rows[0]) return slug;
    slug = `${base}-${crypto.randomInt(1000, 9999)}`;
    attempts += 1;
  }
  return `${base}-${crypto.randomInt(10000, 99999)}`;
}

export class HostingProvisioningService {
  /**
   * Registra (ou reabre) a intencao de provisionamento para um dominio.
   * Idempotente: se ja existe registro 'active' para o dominio, retorna-o sem
   * alterar nada (provisionamento ja concluido). Caso contrario, reseta para
   * 'pending', permitindo reprocessamento de falhas anteriores.
   */
  async registerIntent(input: RegisterIntentInput): Promise<HostingAccountRow> {
    const { organizationId, asaasSubscriptionId, domain } = input;

    const existing = await this.getByDomain(domain);
    if (existing && existing.status === 'active') {
      return existing;
    }

    const result = await query(
      `INSERT INTO public.hosting_accounts
        (organization_id, asaas_subscription_id, domain, status)
       VALUES ($1, $2, $3, 'pending')
       ON CONFLICT (domain) DO UPDATE
       SET organization_id = EXCLUDED.organization_id,
           asaas_subscription_id = EXCLUDED.asaas_subscription_id,
           status = 'pending',
           username = NULL,
           "package" = NULL,
           server_ip = NULL,
           cpanel_url = NULL,
           last_error = NULL,
           updated_at = timezone('utc'::text, now())
       WHERE public.hosting_accounts.status IS DISTINCT FROM 'active'
       RETURNING id, organization_id, asaas_subscription_id, domain, username,
               "package", server_ip, cpanel_url, status, last_error, created_at, updated_at;`,
      [organizationId, asaasSubscriptionId, domain]
    );

    if (result.rows.length === 0) {
      // Outra transacao ja deixou o registro como 'active' entre a leitura e o insert.
      const refreshed = await this.getByDomain(domain);
      if (!refreshed) {
        throw new Error('Não foi possível registrar a intenção de provisionamento de hospedagem.');
      }
      return refreshed;
    }

    return result.rows[0];
  }

  /**
   * Persiste o resultado confirmado do WHM e marca o registro como 'active'.
   * So altera se o registro estiver em 'pending' ou 'failed' (nunca sobrescreve
   * uma conta ja ativa). Chamado apenas apos a confirmacao real do WHM.
   */
  async markProvisioned(input: MarkProvisionedInput): Promise<HostingAccountRow | null> {
    const { hostingAccountId, domain, username, package: pkg, serverIp, cpanelUrl } = input;
    const result = await query(
      `UPDATE public.hosting_accounts
        SET username = $2,
            "package" = $3,
            server_ip = $4,
            cpanel_url = $5,
            status = 'active',
            last_error = NULL,
            updated_at = timezone('utc'::text, now())
        WHERE id = $1
          AND domain = $6
          AND status IN ('pending', 'failed')
        RETURNING id, organization_id, asaas_subscription_id, domain, username,
                "package", server_ip, cpanel_url, status, last_error, created_at, updated_at;`,
      [hostingAccountId, username, pkg, serverIp, cpanelUrl, domain]
    );
    return result.rows[0] ?? null;
  }

  /**
   * Registra uma falha de provisionamento sem desfazer a confirmacao financeira.
   * So altera se o registro estiver em 'pending'. O registro fica 'failed' e
   * recuperavel pelo worker/outbox.
   */
  async markFailed(input: MarkFailedInput): Promise<HostingAccountRow | null> {
    const { hostingAccountId, domain, errorCategory } = input;
    const result = await query(
      `UPDATE public.hosting_accounts
        SET status = 'failed',
            last_error = $2,
            updated_at = timezone('utc'::text, now())
        WHERE id = $1
          AND domain = $3
          AND status = 'pending'
        RETURNING id, organization_id, asaas_subscription_id, domain, username,
                "package", server_ip, cpanel_url, status, last_error, created_at, updated_at;`,
      [hostingAccountId, errorCategory, domain]
    );
    return result.rows[0] ?? null;
  }

  async getByDomain(domain: string): Promise<HostingAccountRow | null> {
    const result = await query(
      `SELECT id, organization_id, asaas_subscription_id, domain, username,
              "package", server_ip, cpanel_url, status, last_error, created_at, updated_at
       FROM public.hosting_accounts
       WHERE domain = $1
       ORDER BY created_at DESC
       LIMIT 1;`,
      [domain]
    );
    return result.rows[0] ?? null;
  }

  async getBySubscription(asaasSubscriptionId: string): Promise<HostingAccountRow | null> {
    const result = await query(
      `SELECT id, organization_id, asaas_subscription_id, domain, username,
              "package", server_ip, cpanel_url, status, last_error, created_at, updated_at
       FROM public.hosting_accounts
       WHERE asaas_subscription_id = $1
       ORDER BY created_at DESC
       LIMIT 1;`,
      [asaasSubscriptionId]
    );
    return result.rows[0] ?? null;
  }

  async getByOrganizationAndDomain(organizationId: string, domain: string): Promise<HostingAccountRow | null> {
    const result = await query(
      `SELECT id, organization_id, asaas_subscription_id, domain, username,
              "package", server_ip, cpanel_url, status, last_error, created_at, updated_at
       FROM public.hosting_accounts
       WHERE organization_id = $1 AND domain = $2
       ORDER BY created_at DESC
       LIMIT 1;`,
      [organizationId, domain]
    );
    return result.rows[0] ?? null;
  }

  async getPending(limit = 20): Promise<HostingAccountRow[]> {
    const safeLimit = Number.isFinite(limit) && limit >= 0 ? Math.floor(limit) : 20;
    const result = await query(
      `SELECT id, organization_id, asaas_subscription_id, domain, username,
              "package", server_ip, cpanel_url, status, last_error, created_at, updated_at
       FROM public.hosting_accounts
       WHERE status = 'pending'
       ORDER BY created_at ASC, id ASC
       LIMIT $1;`,
      [safeLimit]
    );
    return result.rows.map((row: Record<string, unknown>) => ({
      id: String(row.id),
      organization_id: String(row.organization_id),
      asaas_subscription_id: String(row.asaas_subscription_id),
      domain: String(row.domain),
      username: (row.username as string | null) ?? null,
      package: (row.package as string | null) ?? null,
      server_ip: (row.server_ip as string | null) ?? null,
      cpanel_url: (row.cpanel_url as string | null) ?? null,
      status: row.status as HostingStatus,
      last_error: (row.last_error as string | null) ?? null,
      created_at: row.created_at as Date,
      updated_at: row.updated_at as Date,
    }));
  }

  async getFailed(limit = 20): Promise<HostingAccountRow[]> {
    const safeLimit = Number.isFinite(limit) && limit >= 0 ? Math.floor(limit) : 20;
    const result = await query(
      `SELECT id, organization_id, asaas_subscription_id, domain, username,
              "package", server_ip, cpanel_url, status, last_error, created_at, updated_at
       FROM public.hosting_accounts
       WHERE status = 'failed'
       ORDER BY created_at ASC, id ASC
       LIMIT $1;`,
      [safeLimit]
    );
    return result.rows.map((row: Record<string, unknown>) => ({
      id: String(row.id),
      organization_id: String(row.organization_id),
      asaas_subscription_id: String(row.asaas_subscription_id),
      domain: String(row.domain),
      username: (row.username as string | null) ?? null,
      package: (row.package as string | null) ?? null,
      server_ip: (row.server_ip as string | null) ?? null,
      cpanel_url: (row.cpanel_url as string | null) ?? null,
      status: row.status as HostingStatus,
      last_error: (row.last_error as string | null) ?? null,
      created_at: row.created_at as Date,
      updated_at: row.updated_at as Date,
    }));
  }

  /**
   * Resolve (ou cria, de forma minima) a organizacao associada ao comprador do
   * checkout de hospedagem. Nao cria auth.users, membros nem leads (fora do escopo
   * do provisionamento de hospedagem): apenas garante uma organizacao para a
   * associacao obrigatoria da conta de hospedagem.
   */
  async resolveOrCreateCheckoutOrganization(input: ResolveOrganizationInput): Promise<{ id: string; name: string; slug: string }> {
    const { name, email, phone, companyName } = input;
    const cleanPhone = (phone || '').replace(/\D/g, '');
    const cleanEmail = (email || '').toLowerCase().trim();

    // 1. Associacao existente por telefone do WhatsApp.
    if (cleanPhone) {
      const byPhone = await query(
        'SELECT id, name, slug FROM public.organizations WHERE whatsapp_phone = $1 LIMIT 1;',
        [cleanPhone]
      );
      if (byPhone.rows[0]) return byPhone.rows[0];
    }

    // 2. Associacao existente por e-mail vinculado a um lead da organizacao.
    if (cleanEmail) {
      const byEmail = await query(
        `SELECT o.id, o.name, o.slug
         FROM public.leads l
         JOIN public.organizations o ON o.id = l.organization_id
         WHERE LOWER(l.email) = $1
         LIMIT 1;`,
        [cleanEmail]
      );
      if (byEmail.rows[0]) return byEmail.rows[0];
    }

    // 3. Organizacao minima apenas para associacao de hospedagem.
    const displayName = (companyName || name || 'Cliente').trim();
    const slug = await uniqueSlug(slugify(displayName));

    const result = await query(
      `INSERT INTO public.organizations (name, slug, category, plan, whatsapp_phone)
       VALUES ($1, $2, 'hospedagem', 'Hospedagem', $3)
       RETURNING id, name, slug;`,
      [displayName, slug, cleanPhone || null]
    );
    return result.rows[0];
  }
}

export const hostingProvisioningService = new HostingProvisioningService();

/**
 * Reduz um erro de provisionamento a uma categoria generica para rastreabilidade.
 * Nunca expoe credenciais, senhas cPanel nem mensagens brutas do provedor.
 */
export function categorizeProvisioningError(error: unknown): string {
  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    if (
      message.includes('econnrefused') ||
      message.includes('eai_again') ||
      message.includes('timeout') ||
      message.includes('network')
    ) {
      return 'external_unavailable';
    }
    if (message.includes('already exists') || message.includes('já existe')) {
      return 'already_exists';
    }
    return 'external';
  }
  return 'unknown';
}
