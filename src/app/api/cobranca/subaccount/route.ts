import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { optionalEnv } from '@/lib/env';
import { AsaasService, asaasService } from '@/lib/asaas';
import { encryptTenantSecret } from '@/lib/secret-box';
import { assertPlanEntitlement } from '@/lib/plan-entitlements';
import {
  assertSessionAndOrganization,
  authErrorResponse,
  extractOrgIdFromBody,
} from '@/lib/authz';

function hashToken(token: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(token, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { org } = await assertSessionAndOrganization(req, extractOrgIdFromBody(body));
    await assertPlanEntitlement(org.organizationId, 'cobranca');

    const mode = body?.mode === 'connect_existing' ? 'connect_existing' : 'create_subaccount';
    const appBase = (optionalEnv('APP_URL_BASE') || 'https://hub.agillex.com.br').replace(/\/+$/, '');
    const webhookUrl = `${appBase}/api/webhooks/asaas-tenant/${org.organizationId}`;
    const webhookAuthToken = crypto.randomBytes(24).toString('hex');
    const webhookAuthTokenHash = hashToken(webhookAuthToken);

    let asaasAccountId = '';
    let walletId = '';
    let apiKeyToEncrypt = '';
    const cpfCnpj = String(body?.cpfCnpj || '').replace(/\D/g, '');
    const contactEmail = String(body?.email || '').trim().toLowerCase();

    if (mode === 'connect_existing') {
      const providedKey = String(body?.apiKey || '').trim();
      if (providedKey.length < 16) {
        return NextResponse.json({ error: 'API Key Asaas inválida.' }, { status: 400 });
      }
      const client = new AsaasService({ apiKey: providedKey });
      // Validar API Key na API v3 antes de persistir
      await client.getPayment('non_existent_probe_id').catch((err: Error) => {
        if (err.message.includes('Status 401') || err.message.includes('Status 403')) {
          throw new Error('API Key Asaas rejeitada pelo gateway (401/403).');
        }
      });
      apiKeyToEncrypt = providedKey;
      walletId = String(body?.walletId || '').trim();
      asaasAccountId = String(body?.accountId || 'external').trim();
      await client
        .registerWebhook({
          name: `Agillex Cobrança - ${org.organizationSlug}`,
          url: webhookUrl,
          email: contactEmail || `financeiro@${org.organizationSlug}.com.br`,
          authToken: webhookAuthToken,
        })
        .catch((err) => console.warn('[Cobrança Subaccount] Falha ao registrar webhook na conta externa:', err?.message));
    } else {
      if (!asaasService.hasCredentials()) {
        return NextResponse.json(
          { error: 'ASAAS_API_KEY master não configurada no servidor.' },
          { status: 503 }
        );
      }

      const name = String(body?.name || '').trim();
      const phone = String(body?.mobilePhone || body?.phone || '').replace(/\D/g, '');
      if (!name || cpfCnpj.length < 11 || !contactEmail || phone.length < 10) {
        return NextResponse.json(
          { error: 'Nome/Razão Social, CPF/CNPJ, e-mail e celular com DDD são obrigatórios para criar a subconta Asaas.' },
          { status: 400 }
        );
      }

      const created = await asaasService.createSubaccount({
        name,
        email: contactEmail,
        cpfCnpj,
        mobilePhone: phone,
        incomeValue: Number(body?.incomeValue || 5000),
        postalCode: typeof body?.postalCode === 'string' ? body.postalCode : undefined,
        address: typeof body?.address === 'string' ? body.address : undefined,
        addressNumber: typeof body?.addressNumber === 'string' ? body.addressNumber : undefined,
        province: typeof body?.province === 'string' ? body.province : undefined,
        companyType: body?.companyType,
        birthDate: typeof body?.birthDate === 'string' ? body.birthDate : undefined,
      });

      asaasAccountId = created.id;
      walletId = created.walletId;
      apiKeyToEncrypt = created.apiKey;

      const subClient = new AsaasService({ apiKey: created.apiKey });
      await subClient
        .registerWebhook({
          name: `Agillex Cobrança - ${org.organizationSlug}`,
          url: webhookUrl,
          email: contactEmail,
          authToken: webhookAuthToken,
        })
        .catch((err) => console.warn('[Cobrança Subaccount] Falha ao registrar webhook na subconta:', err?.message));
    }

    const encrypted = encryptTenantSecret(apiKeyToEncrypt);

    await query(
      `INSERT INTO public.organization_asaas_accounts (
         organization_id, asaas_account_id, wallet_id, api_key_encrypted,
         webhook_auth_token_hash, account_status, cpf_cnpj, updated_at
       ) VALUES ($1::uuid, $2, $3, $4, $5, 'active', $6, NOW())
       ON CONFLICT (organization_id) DO UPDATE SET
         asaas_account_id = EXCLUDED.asaas_account_id,
         wallet_id = EXCLUDED.wallet_id,
         api_key_encrypted = EXCLUDED.api_key_encrypted,
         webhook_auth_token_hash = EXCLUDED.webhook_auth_token_hash,
         account_status = 'active',
         cpf_cnpj = EXCLUDED.cpf_cnpj,
         updated_at = NOW();`,
      [org.organizationId, asaasAccountId, walletId || null, encrypted, webhookAuthTokenHash, cpfCnpj || null]
    );

    if (walletId) {
      await query(
        `UPDATE public.organizations SET asaas_wallet_id = $1, updated_at = NOW() WHERE id = $2::uuid;`,
        [walletId, org.organizationId]
      );
    }

    return NextResponse.json({
      success: true,
      subaccount: {
        connected: true,
        asaasAccountId,
        walletId,
        accountStatus: 'active',
      },
    });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') return authErrorResponse(error);
    if ((error as { statusCode?: number })?.statusCode) {
      return NextResponse.json(
        { error: (error as Error).message },
        { status: (error as { statusCode: number }).statusCode }
      );
    }
    console.error('[Cobrança Subaccount POST]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro ao configurar subconta Asaas.' },
      { status: 500 }
    );
  }
}
