import crypto from 'node:crypto';
import { query } from '@/lib/db';
import { optionalEnv } from '@/lib/env';

export interface EvolutionInstanceStatus {
  configured: boolean;
  instanceName: string;
  state: 'open' | 'connecting' | 'close' | 'not_found' | 'unconfigured';
  qrCodeBase64?: string | null;
  pairingCode?: string | null;
  webhookConfigured: boolean;
  lastError?: string;
}

function getConfig() {
  const rawUrl = optionalEnv('EVOLUTION_API_URL') || optionalEnv('NEXT_PUBLIC_EVOLUTION_API_URL');
  const apiKey = optionalEnv('EVOLUTION_API_KEY')?.trim();
  const baseUrl = rawUrl ? rawUrl.replace(/\/+$/, '') : undefined;
  const validKey = Boolean(apiKey && apiKey !== 'MatrizSuperSecretApiKey2026' && !apiKey.startsWith('sua-chave-'));
  return {
    configured: Boolean(baseUrl && validKey),
    baseUrl,
    apiKey: validKey ? apiKey : undefined,
  };
}

export function sanitizeInstanceName(orgSlug: string): string {
  const clean = String(orgSlug || 'empresa')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `agillex-${clean || 'org'}`;
}

function hashWebhookSecret(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function getWebhookCallbackUrl(): string {
  const appBase = (optionalEnv('APP_URL_BASE') || 'https://hub.agillex.com.br').replace(/\/+$/, '');
  return `${appBase}/api/webhooks/whatsapp`;
}

export async function getOrgEvolutionInstanceRecord(organizationId: string): Promise<{
  id: string;
  instanceName: string;
  active: boolean;
} | null> {
  const res = await query(
    `SELECT id, instance_name, active
     FROM public.evolution_api_instances
     WHERE organization_id = $1::uuid AND active = true AND revoked_at IS NULL
     ORDER BY created_at DESC
     LIMIT 1;`,
    [organizationId]
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: String(row.id),
    instanceName: String(row.instance_name),
    active: Boolean(row.active),
  };
}

async function ensureOrgEvolutionInstanceRecord(organizationId: string, orgSlug: string): Promise<{
  instanceName: string;
  plainWebhookSecret: string | null;
}> {
  const existing = await getOrgEvolutionInstanceRecord(organizationId);
  if (existing) {
    return { instanceName: existing.instanceName, plainWebhookSecret: null };
  }

  const candidate = sanitizeInstanceName(orgSlug);
  const secret = crypto.randomBytes(24).toString('hex');
  const hash = hashWebhookSecret(secret);

  const inserted = await query(
    `INSERT INTO public.evolution_api_instances (organization_id, instance_name, webhook_key_hash, active)
     VALUES ($1::uuid, $2, $3, true)
     ON CONFLICT (instance_name) DO UPDATE SET
       organization_id = EXCLUDED.organization_id,
       webhook_key_hash = EXCLUDED.webhook_key_hash,
       active = true,
       revoked_at = NULL
     RETURNING instance_name;`,
    [organizationId, candidate, hash]
  );

  return {
    instanceName: String(inserted.rows[0]?.instance_name || candidate),
    plainWebhookSecret: secret,
  };
}

async function rotateOrgWebhookSecret(instanceName: string): Promise<string> {
  const secret = crypto.randomBytes(24).toString('hex');
  const hash = hashWebhookSecret(secret);
  await query(
    `UPDATE public.evolution_api_instances
     SET webhook_key_hash = $1, active = true, revoked_at = NULL
     WHERE instance_name = $2;`,
    [hash, instanceName]
  );
  return secret;
}

export async function configureEvolutionWebhook(instanceName: string, webhookSecret: string): Promise<boolean> {
  const { configured, baseUrl, apiKey } = getConfig();
  if (!configured || !baseUrl || !apiKey) return false;

  const res = await fetch(`${baseUrl}/webhook/set/${encodeURIComponent(instanceName)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: apiKey,
    },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      webhook: {
        enabled: true,
        url: getWebhookCallbackUrl(),
        headers: {
          'x-api-key': webhookSecret,
        },
        byEvents: false,
        base64: true,
        events: ['MESSAGES_UPSERT', 'CONNECTION_UPDATE'],
      },
    }),
  });
  return res.ok;
}

export async function getEvolutionConnectionStatus(
  organizationId: string,
  orgSlug: string
): Promise<EvolutionInstanceStatus> {
  const cfg = getConfig();
  const existing = await getOrgEvolutionInstanceRecord(organizationId);
  const instanceName = existing?.instanceName || sanitizeInstanceName(orgSlug);

  if (!cfg.configured || !cfg.baseUrl || !cfg.apiKey) {
    return {
      configured: false,
      instanceName,
      state: 'unconfigured',
      webhookConfigured: Boolean(existing),
      lastError: 'EVOLUTION_API_URL ou EVOLUTION_API_KEY não configurada.',
    };
  }

  try {
    const res = await fetch(`${cfg.baseUrl}/instance/connectionState/${encodeURIComponent(instanceName)}`, {
      headers: { apikey: cfg.apiKey },
      signal: AbortSignal.timeout(8000),
    });

    if (res.status === 404) {
      return {
        configured: true,
        instanceName,
        state: 'not_found',
        webhookConfigured: Boolean(existing),
      };
    }

    if (!res.ok) {
      return {
        configured: true,
        instanceName,
        state: 'close',
        webhookConfigured: Boolean(existing),
        lastError: `HTTP ${res.status}`,
      };
    }

    const data = await res.json().catch(() => ({}));
    const rawState = String(data?.instance?.state || data?.state || 'close').toLowerCase();
    const state =
      rawState === 'open' ? 'open' : rawState === 'connecting' ? 'connecting' : 'close';

    return {
      configured: true,
      instanceName,
      state,
      webhookConfigured: Boolean(existing),
    };
  } catch (err: unknown) {
    return {
      configured: true,
      instanceName,
      state: 'close',
      webhookConfigured: Boolean(existing),
      lastError: err instanceof Error ? err.message : 'Falha de rede na Evolution API',
    };
  }
}

export async function connectOrCreateEvolutionInstance(
  organizationId: string,
  orgSlug: string
): Promise<EvolutionInstanceStatus> {
  const cfg = getConfig();
  const { instanceName, plainWebhookSecret } = await ensureOrgEvolutionInstanceRecord(organizationId, orgSlug);

  if (!cfg.configured || !cfg.baseUrl || !cfg.apiKey) {
    return {
      configured: false,
      instanceName,
      state: 'unconfigured',
      webhookConfigured: false,
      lastError: 'EVOLUTION_API_URL ou EVOLUTION_API_KEY não configurada.',
    };
  }

  const webhookSecret = plainWebhookSecret || (await rotateOrgWebhookSecret(instanceName));

  // Verificar se já existe; senão criar na Evolution API
  const stateRes = await fetch(`${cfg.baseUrl}/instance/connectionState/${encodeURIComponent(instanceName)}`, {
    headers: { apikey: cfg.apiKey },
    signal: AbortSignal.timeout(8000),
  });

  let qrCodeBase64: string | null = null;
  let pairingCode: string | null = null;

  if (stateRes.status === 404) {
    const createRes = await fetch(`${cfg.baseUrl}/instance/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: cfg.apiKey,
      },
      signal: AbortSignal.timeout(12000),
      body: JSON.stringify({
        instanceName,
        integration: 'WHATSAPP-BAILEYS',
        qrcode: true,
        webhook: {
          url: getWebhookCallbackUrl(),
          byEvents: false,
          base64: true,
          headers: {
            'x-api-key': webhookSecret,
          },
          events: ['MESSAGES_UPSERT', 'CONNECTION_UPDATE'],
        },
      }),
    });

    if (!createRes.ok) {
      const errBody = await createRes.text().catch(() => '');
      return {
        configured: true,
        instanceName,
        state: 'close',
        webhookConfigured: false,
        lastError: `Falha ao criar instância (${createRes.status}): ${errBody.slice(0, 150)}`,
      };
    }

    const createdJson = await createRes.json().catch(() => ({}));
    qrCodeBase64 = createdJson?.qrcode?.base64 || createdJson?.base64 || null;
    pairingCode = createdJson?.qrcode?.pairingCode || createdJson?.pairingCode || null;
  } else {
    const stateJson = await stateRes.json().catch(() => ({}));
    const rawState = String(stateJson?.instance?.state || stateJson?.state || 'close').toLowerCase();

    if (rawState === 'open') {
      await configureEvolutionWebhook(instanceName, webhookSecret).catch(() => false);
      return {
        configured: true,
        instanceName,
        state: 'open',
        qrCodeBase64: null,
        webhookConfigured: true,
      };
    }
  }

  await configureEvolutionWebhook(instanceName, webhookSecret).catch(() => false);

  if (!qrCodeBase64) {
    const connectRes = await fetch(`${cfg.baseUrl}/instance/connect/${encodeURIComponent(instanceName)}`, {
      headers: { apikey: cfg.apiKey },
      signal: AbortSignal.timeout(10000),
    });
    if (connectRes.ok) {
      const connectJson = await connectRes.json().catch(() => ({}));
      qrCodeBase64 = connectJson?.base64 || connectJson?.qrcode?.base64 || null;
      pairingCode = connectJson?.pairingCode || connectJson?.qrcode?.pairingCode || null;
    }
  }

  const normalizedQr =
    qrCodeBase64 && !qrCodeBase64.startsWith('data:image')
      ? `data:image/png;base64,${qrCodeBase64}`
      : qrCodeBase64;

  return {
    configured: true,
    instanceName,
    state: 'connecting',
    qrCodeBase64: normalizedQr,
    pairingCode,
    webhookConfigured: true,
  };
}

export async function logoutEvolutionInstance(organizationId: string): Promise<boolean> {
  const cfg = getConfig();
  const existing = await getOrgEvolutionInstanceRecord(organizationId);
  if (!existing || !cfg.configured || !cfg.baseUrl || !cfg.apiKey) return false;

  const res = await fetch(`${cfg.baseUrl}/instance/logout/${encodeURIComponent(existing.instanceName)}`, {
    method: 'DELETE',
    headers: { apikey: cfg.apiKey },
    signal: AbortSignal.timeout(8000),
  });
  return res.ok;
}

export async function downloadEvolutionMediaBase64(params: {
  instanceName: string;
  messageId: string;
}): Promise<{ base64: string; mimetype?: string } | null> {
  const cfg = getConfig();
  if (!cfg.configured || !cfg.baseUrl || !cfg.apiKey) return null;

  const res = await fetch(
    `${cfg.baseUrl}/chat/getBase64FromMediaMessage/${encodeURIComponent(params.instanceName)}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: cfg.apiKey,
      },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        message: { key: { id: params.messageId } },
        convertToMp4: false,
      }),
    }
  );
  if (!res.ok) return null;
  const json = await res.json().catch(() => null);
  if (!json?.base64) return null;
  return { base64: String(json.base64), mimetype: json.mimetype ? String(json.mimetype) : undefined };
}

/**
 * Envia WhatsApp dando prioridade à instância Evolution API exclusiva da organização
 * cadastrada no banco; faz fallback para a instância global da plataforma se não houver.
 */
export async function sendTenantWhatsAppText(
  organizationId: string,
  phone: string,
  text: string
): Promise<boolean> {
  const { notificationService } = await import('@/lib/notifications');
  const orgInst = await getOrgEvolutionInstanceRecord(organizationId).catch(() => null);
  return notificationService.sendWhatsAppText(phone, text, orgInst?.instanceName);
}
