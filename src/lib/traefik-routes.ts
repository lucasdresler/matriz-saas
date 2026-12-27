import fs from 'node:fs/promises';
import path from 'node:path';

const HOSTNAME_REGEX = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

export function isValidCustomDomain(raw: string): boolean {
  const host = raw.trim().toLowerCase();
  if (!HOSTNAME_REGEX.test(host)) return false;
  if (
    host === 'agillex.com.br' ||
    host.endsWith('.agillex.com.br') ||
    host === 'alllogiconline.com.br' ||
    host.endsWith('.alllogiconline.com.br')
  ) {
    return false;
  }
  return true;
}

/**
 * Grava ou remove o arquivo dinâmico do Traefik para o domínio próprio do parceiro.
 * Falha silenciosamente caso o diretório dinâmico não esteja montado (ex.: ambiente local).
 */
export async function syncPartnerTraefikRoute(
  organizationId: string,
  customDomain: string
): Promise<{ synced: boolean; domain?: string }> {
  const dir = process.env.TRAEFIK_DYNAMIC_DIR?.trim() || '/app/traefik-dynamic';
  try {
    const stat = await fs.stat(dir);
    if (!stat.isDirectory()) return { synced: false };
  } catch {
    return { synced: false };
  }

  const safeId = organizationId.replace(/[^a-zA-Z0-9-]/g, '');
  if (!safeId) return { synced: false };
  const filePath = path.join(dir, `partner-${safeId}.yml`);
  const domain = customDomain.trim().toLowerCase();

  if (!domain || !isValidCustomDomain(domain)) {
    try {
      await fs.unlink(filePath);
    } catch {
      // Arquivo não existia
    }
    return { synced: false };
  }

  const yaml = `http:
  routers:
    partner-${safeId}:
      rule: "Host(\`${domain}\`)"
      entryPoints:
        - websecure
      service: matriz-saas-partner-upstream
      tls:
        certResolver: letsencrypt
  services:
    matriz-saas-partner-upstream:
      loadBalancer:
        servers:
          - url: "http://matriz-saas:3000"
`;

  await fs.writeFile(filePath, yaml, 'utf8');
  return { synced: true, domain };
}
