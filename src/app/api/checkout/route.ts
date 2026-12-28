import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { asaasService } from '@/lib/asaas';
import { getPlanIncludedModules, getPlanPrice, SAAS_PLANS } from '@/types/pricing';
import { whmService, type WhmAccountResult } from '@/lib/whm';
import { notificationService } from '@/lib/notifications';
import {
  hostingProvisioningService,
  categorizeProvisioningError,
} from '@/lib/hosting-provisioning';
import { generateTemporaryPassword, hashPassword } from '@/lib/auth';
import { isValidCpfOrCnpj, normalizeDocument } from '@/lib/document';
import { query, withTransaction } from '@/lib/db';
import { createCheckoutStatusToken } from '@/lib/checkout-token';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import {
  buildAffiliateExternalReference,
  buildHostingAffiliateExternalReference,
  getAffiliateCategoryForModule,
  getAffiliateClickAtFromRequest,
  getAffiliateClickProofFromRequest,
  getAffiliateCodeFromRequest,
  normalizeAffiliateClickAt,
  normalizeAffiliateClickProof,
  normalizeAffiliateCode,
  resolveAffiliateAttributionFromRequest,
  registerAffiliatePaymentReference,
} from '@/lib/affiliate-referral';

class TrialAccountAlreadyExistsError extends Error {}

const VALID_CYCLES = new Set(['monthly', 'yearly']);
const VALID_BILLING_METHODS = new Set(['CREDIT_CARD', 'DEBIT_CARD', 'PIX', 'BOLETO']);
const DOMAIN_REGEX = /^[a-z0-9][a-z0-9.-]{1,250}\.[a-z]{2,}$/;

function sanitizeProvisioning(result: WhmAccountResult | null): Omit<WhmAccountResult, 'rawResponse'> | null {
  if (!result) return null;
  return {
    success: result.success,
    domain: result.domain,
    username: result.username,
    password: result.password,
    cpanelUrl: result.cpanelUrl,
    serverIp: result.serverIp,
    nameservers: result.nameservers,
    package: result.package,
    message: result.message,
  };
}

const CHECKOUT_CORS_ORIGINS = new Set([
  'https://agillex.com.br',
  'https://www.agillex.com.br',
  'https://alllogiconline.com.br',
  'https://www.alllogiconline.com.br',
]);

function withCheckoutCors(response: NextResponse, request: Request): NextResponse {
  const origin = request.headers.get('origin');
  if (origin && CHECKOUT_CORS_ORIGINS.has(origin)) {
    response.headers.set('Access-Control-Allow-Origin', origin);
    response.headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    response.headers.set('Access-Control-Allow-Headers', 'Content-Type');
    response.headers.set('Access-Control-Max-Age', '600');
    response.headers.append('Vary', 'Origin');
  }
  return response;
}

function checkoutJson(request: Request, body: unknown, init?: ResponseInit): NextResponse {
  return withCheckoutCors(NextResponse.json(body, init), request);
}

async function registerHostingIntentOnCheckout(params: {
  name: string;
  email: string;
  phone: string;
  cpfCnpj: string;
  companyName?: string;
  asaasReferenceId: string;
  domain: string;
  billingLabel: string;
}): Promise<void> {
  try {
    const organization = await hostingProvisioningService.resolveOrCreateCheckoutOrganization({
      name: params.name,
      email: params.email,
      phone: params.phone,
      cpfCnpj: params.cpfCnpj,
      companyName: params.companyName,
    });
    await hostingProvisioningService.registerIntent({
      organizationId: organization.id,
      asaasSubscriptionId: params.asaasReferenceId,
      domain: params.domain,
    });
  } catch (intentErr) {
    // Nao bloqueia a cobranca gerada: a confirmacao financeira eh preservada e
    // o provisionamento pode ser recuperado pelo trabalhador de outbox.
    console.error(`[API Checkout] Falha ao registrar intencao de hospedagem (${params.billingLabel}):`, intentErr);
  }
}

export async function OPTIONS(request: Request) {
  const origin = request.headers.get('origin');
  if (origin && !CHECKOUT_CORS_ORIGINS.has(origin)) {
    return new NextResponse(null, { status: 403 });
  }
  return withCheckoutCors(new NextResponse(null, { status: 204 }), request);
}

export async function POST(request: Request) {
  try {
    const hasIpHeader = Boolean(request.headers?.get?.('x-forwarded-for') || request.headers?.get?.('x-real-ip'));
    if (hasIpHeader) {
      const clientIp = getClientIp(request.headers);
      const rl = checkRateLimit(`checkout:${clientIp}`, 30, 15 * 60 * 1000);
      if (!rl.allowed) {
        return checkoutJson(
          request,
          { error: 'Muitas tentativas em sequência. Aguarde alguns minutos e tente novamente.' },
          { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } }
        );
      }
    }

    const body = await request.json();
    const {
      name,
      email,
      phone,
      cpfCnpj,
      companyName,
      planId,
      cycle = 'monthly',
      billingMethod = 'PIX',
      creditCard,
      isTrial = false,
      domain = '',
      affiliateCode: bodyAffiliateCode,
      affiliateClickedAt: bodyAffiliateClickedAt,
      affiliateClickProof: bodyAffiliateClickProof,
    } = body;

    // Validações basicas
    if (
      typeof name !== 'string' || !name.trim() || name.trim().length > 200
      || typeof email !== 'string' || !email.trim() || email.trim().length > 255
      || typeof phone !== 'string' || !phone.trim() || phone.trim().length > 40
    ) {
      return checkoutJson(request,
        { error: 'Nome, e-mail e telefone sao obrigatorios.' },
        { status: 400 }
      );
    }

    if (typeof cycle !== 'string' || !VALID_CYCLES.has(cycle)) {
      return checkoutJson(request,
        { error: 'Ciclo de cobrança inválido.' },
        { status: 400 }
      );
    }

    if (!isTrial && (typeof billingMethod !== 'string' || !VALID_BILLING_METHODS.has(billingMethod))) {
      return checkoutJson(request,
        { error: 'Forma de pagamento não suportada.' },
        { status: 400 }
      );
    }

    const cleanDomain = typeof domain === 'string' ? domain.trim().toLowerCase() : '';
    if (cleanDomain && !DOMAIN_REGEX.test(cleanDomain)) {
      return checkoutJson(request,
        { error: 'Domínio informado em formato inválido.' },
        { status: 400 }
      );
    }

    const plan =
      typeof planId === 'string' && Object.prototype.hasOwnProperty.call(SAAS_PLANS, planId)
        ? SAAS_PLANS[planId]
        : undefined;
    if (!plan) {
      return checkoutJson(request,
        { error: 'Plano inválido ou indisponível.' },
        { status: 400 }
      );
    }

    if (isTrial && (plan.module === 'hospedagem' || plan.module === 'vps' || plan.module === 'dominio')) {
      return checkoutJson(request,
        { error: 'Este produto não possui período de teste gratuito.' },
        { status: 400 }
      );
    }

    const effectiveCycle = plan.module === 'dominio' ? 'yearly' : cycle;

    const resolvedCookieCode = getAffiliateCodeFromRequest(request);
    const resolvedCookieClickAt = getAffiliateClickAtFromRequest(request);
    const resolvedCookieClickProof = getAffiliateClickProofFromRequest(request);
    const affiliateAttribution = await resolveAffiliateAttributionFromRequest(request, {
      email,
      phone,
      cnpj: cpfCnpj,
      currentAffiliateCode: resolvedCookieCode || normalizeAffiliateCode(bodyAffiliateCode),
      currentAffiliateClickedAt: resolvedCookieClickAt || normalizeAffiliateClickAt(bodyAffiliateClickedAt),
      currentAffiliateClickProof: resolvedCookieClickProof || normalizeAffiliateClickProof(bodyAffiliateClickProof),
    });
    const affiliateCode = affiliateAttribution.affiliateCode;
    const manualLeadProtocol = affiliateAttribution.manualLeadProtocol;
    const affiliateCategory = getAffiliateCategoryForModule(plan.module);
    const eligibleAffiliateCode = affiliateCategory === 'saas' ? affiliateCode : null;
    const affiliateExternalReference = affiliateCategory === 'saas'
      ? buildAffiliateExternalReference(affiliateCode, plan.id, effectiveCycle as 'monthly' | 'yearly')
      : undefined;

    // Fluxo de ativação de teste gratuito (14 dias)
    if (isTrial) {
      const cleanEmail = email.trim().toLowerCase();
      if (cleanEmail.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return checkoutJson(request,
          { error: 'Informe um endereço de e-mail válido.' },
          { status: 400 }
        );
      }
      if (!isValidCpfOrCnpj(cpfCnpj)) {
        return checkoutJson(request,
          { error: 'Informe um CPF ou CNPJ válido.' },
          { status: 400 }
        );
      }
      const cleanDoc = normalizeDocument(cpfCnpj);

      const targetCompanyName = companyName || name;
      const cleanPhone = phone.replace(/\D/g, '');
      const tenantSlug = (companyName || name)
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)+/g, '') || `empresa-${Date.now()}`;
      const tempPassword = generateTemporaryPassword();
      const passwordHash = hashPassword(tempPassword);
      let userId: string;
      let organizationCreatedAt: Date;
      let isExistingAccount = false;
      let existingCompanyName = targetCompanyName;

      try {
        const account = await withTransaction(async (client) => {
          // 1. Verifica conta existente pelo CPF/CNPJ (identificador principal) ou e-mail (legado)
          const existingCheck = await client.query(
            `SELECT o.id AS org_id, o.name AS org_name, o.slug, o.category, o.plan, o.created_at, o.enabled_modules,
                    u.id AS user_id, u.name AS user_name, u.email, u.role AS user_role
             FROM public.organizations o
             JOIN public.organization_members om ON om.organization_id = o.id
             JOIN auth.users u ON u.id = om.user_id
             WHERE o.slug <> 'alllogic'
               AND (o.cpf_cnpj = $1 OR u.cpf_cnpj = $1 OR LOWER(u.email) = $2)
             ORDER BY CASE WHEN o.cpf_cnpj = $1 THEN 0 WHEN u.cpf_cnpj = $1 THEN 1 ELSE 2 END, o.created_at ASC
             LIMIT 1
             FOR UPDATE OF o;`,
            [cleanDoc, cleanEmail]
          );

          if (existingCheck.rows.length > 0) {
            const existing = existingCheck.rows[0];
            if (existing.user_role === 'super_admin') {
              throw new TrialAccountAlreadyExistsError('CONFLICT_SUPER_ADMIN');
            }
            const orgCreatedAt = new Date(existing.created_at);
            const diffDays = (Date.now() - orgCreatedAt.getTime()) / (1000 * 60 * 60 * 24);
            const isTrialExpired = diffDays >= 14;

            // Se os 14 dias expiraram: bloqueio estrito com os mesmos dados de acesso
            if (isTrialExpired) {
              const expDate = new Date(orgCreatedAt.getTime() + 14 * 24 * 60 * 60 * 1000).toLocaleDateString('pt-BR');
              throw new Error(`TRIAL_EXPIRED:${expDate}`);
            }

            // Ainda dentro do período de 14 dias: permite adicionar o novo módulo sem qualquer intervenção
            let currentModules: string[] = Array.isArray(existing.enabled_modules) && existing.enabled_modules.length > 0
              ? [...existing.enabled_modules]
              : [];

            if (currentModules.length === 0) {
              if (existing.category === 'combo') {
                currentModules = ['agenda', 'atendimento', 'crm', 'cobranca'];
              } else if (existing.category === 'destrava') {
                currentModules = ['agenda', 'atendimento', 'crm', 'reputacao'];
              } else if (existing.category === 'agenda' || existing.slug === 'salao-bonitao') {
                currentModules = ['agenda'];
              } else if (existing.category) {
                currentModules = [existing.category];
              } else {
                currentModules = ['agenda'];
              }
            }

            const includedModules = getPlanIncludedModules(plan);
            if (plan.module === 'combo') {
              currentModules = includedModules;
            } else {
              currentModules = Array.from(new Set([...currentModules, ...includedModules]));
            }

            await client.query(
              `UPDATE public.organizations
               SET enabled_modules = $1,
                   cpf_cnpj = COALESCE(cpf_cnpj, $2),
                   affiliate_code = COALESCE($3, affiliate_code),
                   updated_at = NOW()
               WHERE id = $4;`,
              [currentModules, cleanDoc, eligibleAffiliateCode, existing.org_id]
            );
            await client.query(
              `UPDATE auth.users
               SET cpf_cnpj = COALESCE(cpf_cnpj, $1)
               WHERE id = $2
                 AND NOT EXISTS (SELECT 1 FROM auth.users u2 WHERE u2.cpf_cnpj = $1 AND u2.id <> $2);`,
              [cleanDoc, existing.user_id]
            );

            // Registra novo lead / histórico
            await client.query(
              `INSERT INTO public.leads (organization_id, name, phone, whatsapp, email, status, service_interest)
               VALUES ($1, $2, $3, $3, $4, 'novo', $5);`,
              [existing.org_id, name, cleanPhone, cleanEmail, `Trial 14 dias - Adição de Módulo: ${plan.name}`]
            );

            return {
              userId: existing.user_id,
              organizationCreatedAt: orgCreatedAt,
              isExistingAccount: true,
              companyName: existing.org_name,
            };
          }

          // 2. Se NÃO existe organização anterior para o e-mail: valida conflitos de telefone/usuário sem sobrescrever conta existente
          if (cleanPhone) {
            const phoneConflict = await client.query(
              `SELECT id FROM public.organizations WHERE slug <> 'alllogic' AND whatsapp_phone = $1 LIMIT 1;`,
              [cleanPhone]
            );
            if (phoneConflict.rows.length > 0) {
              throw new TrialAccountAlreadyExistsError('PHONE_CONFLICT');
            }
          }

          const userConflict = await client.query(
            `SELECT id FROM auth.users WHERE LOWER(email) = $1 LIMIT 1;`,
            [cleanEmail]
          );
          if (userConflict.rows.length > 0) {
            throw new TrialAccountAlreadyExistsError('EMAIL_CONFLICT');
          }

          const userResult = await client.query(
            `INSERT INTO auth.users (email, cpf_cnpj, password_hash, name, role, must_change_password)
             VALUES ($1, $2, $3, $4, 'owner', true)
             RETURNING id;`,
            [cleanEmail, cleanDoc, passwordHash, name.trim()]
          );
          const user = userResult.rows[0];

          let finalSlug = tenantSlug;
          const existingSlug = await client.query('SELECT id FROM public.organizations WHERE slug = $1 LIMIT 1;', [finalSlug]);
          if (existingSlug.rows.length > 0) {
            let counter = 2;
            let resolved = false;
            while (counter <= 50) {
              const candidate = `${tenantSlug}-${counter}`;
              const check = await client.query('SELECT id FROM public.organizations WHERE slug = $1 LIMIT 1;', [candidate]);
              if (check.rows.length === 0) {
                finalSlug = candidate;
                resolved = true;
                break;
              }
              counter++;
            }
            if (!resolved) {
              finalSlug = `${tenantSlug}-${crypto.randomBytes(4).toString('hex')}`;
            }
          }

          const initialModules = getPlanIncludedModules(plan);

          const orgRes = await client.query(
            `INSERT INTO public.organizations (name, slug, category, plan, whatsapp_phone, cpf_cnpj, enabled_modules, affiliate_code)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING id, created_at;`,
            [targetCompanyName, finalSlug, plan.module, plan.name, cleanPhone, cleanDoc, initialModules, eligibleAffiliateCode]
          );
          const orgId = orgRes.rows[0]?.id;
          const orgCreatedAt = orgRes.rows[0]?.created_at;

          if (!orgId || !orgCreatedAt) {
            throw new Error('Não foi possível criar a organização do teste.');
          }

          await client.query(
            `INSERT INTO public.organization_members (organization_id, user_id, role)
             VALUES ($1, $2, 'owner')
             ON CONFLICT (organization_id, user_id) DO NOTHING;`,
            [orgId, user.id]
          );

          await client.query(
            `INSERT INTO public.leads (organization_id, name, phone, whatsapp, email, status, service_interest)
             VALUES ($1, $2, $3, $3, $4, 'novo', $5);`,
            [orgId, name, cleanPhone, cleanEmail, `Trial 14 dias - ${plan.name}`]
          );

          return {
            userId: user.id,
            organizationCreatedAt: orgCreatedAt,
            isExistingAccount: false,
            companyName: targetCompanyName,
          };
        });

        userId = account.userId;
        organizationCreatedAt = account.organizationCreatedAt;
        isExistingAccount = account.isExistingAccount;
        existingCompanyName = account.companyName;
      } catch (dbErr: unknown) {
        const dbErrorMessage = dbErr instanceof Error ? dbErr.message : '';
        if (dbErrorMessage.startsWith('TRIAL_EXPIRED:')) {
          const expDate = dbErrorMessage.split(':')[1];
          return checkoutJson(request,
            { error: `O período de testes gratuito de 14 dias para esta conta encerrou em ${expDate}. Acesse o painel (https://hub.agillex.com.br) para assinar um plano definitivo.` },
            { status: 403 }
          );
        }
        if (dbErr instanceof TrialAccountAlreadyExistsError) {
          return checkoutJson(request,
            { error: 'Não foi possível iniciar um novo cadastro com esses dados. Confira as informações ou procure o suporte.' },
            { status: 409 }
          );
        }
        throw dbErr;
      }

      const trialEndDate = new Date(organizationCreatedAt);
      trialEndDate.setDate(trialEndDate.getDate() + 14);

      if (isExistingAccount) {
        // Cliente já cadastrado dentro do teste: notifica adição do módulo e mantém senha atual
        await notificationService.notifyTrialModuleAdded({
          customerName: name,
          phone,
          email: cleanEmail,
          planName: plan.name,
          trialEndDate: trialEndDate.toISOString(),
          companyName: existingCompanyName,
        });

        await notificationService.notifyNewTrialLead({
          customerName: name,
          companyName: existingCompanyName,
          phone,
          email: cleanEmail,
          planName: `${plan.name} (Adicionado ao Teste)`,
          trialEndDate: trialEndDate.toISOString(),
        });

        return checkoutJson(request, {
          success: true,
          status: 'trial',
          isExistingAccount: true,
          plan: plan.name,
          companyName: existingCompanyName,
          trialEndDate: trialEndDate.toISOString(),
          message: `Módulo ${plan.name} ativado com sucesso no seu período de testes! Acesse com seu login habitual em https://hub.agillex.com.br.`,
        });
      }

      const whatsappDelivered = await notificationService.notifyTrialWelcome({
        customerName: name,
        phone,
        email: cleanEmail,
        planName: plan.name,
        trialEndDate: trialEndDate.toISOString(),
        tempPassword,
      });

      if (!whatsappDelivered) {
        try {
          await withTransaction(async (client) => {
            await client.query(
              `UPDATE auth.users
               SET password_hash = NULL, updated_at = NOW()
               WHERE id = $1 AND password_hash = $2;`,
              [userId, passwordHash]
            );
          });
        } catch (resetError) {
          console.error('[API Checkout Trial] Não foi possível invalidar a senha não entregue:', resetError);
          throw new Error('Falha ao entregar o acesso e invalidar a senha provisória.');
        }

        return checkoutJson(request,
          { error: 'Seu cadastro foi salvo, mas não conseguimos enviar a senha provisória pelo WhatsApp. Verifique o número e tente novamente.' },
          { status: 502 }
        );
      }

      await notificationService.notifyNewTrialLead({
        customerName: name,
        companyName: targetCompanyName,
        phone,
        email: cleanEmail,
        planName: plan.name,
        trialEndDate: trialEndDate.toISOString(),
      });

      return checkoutJson(request, {
        success: true,
        status: 'trial',
        plan: plan.name,
        companyName: targetCompanyName,
        trialEndDate: trialEndDate.toISOString(),
        message: 'Teste gratuito ativado! Enviamos sua senha provisória pelo WhatsApp informado.',
      });
    }

    if (plan.module === 'hospedagem' && !cleanDomain) {
      return checkoutJson(request,
        { error: 'Domínio é obrigatório para contratação de hospedagem.' },
        { status: 400 }
      );
    }

    if (plan.module === 'dominio' && !cleanDomain) {
      return checkoutJson(request,
        { error: 'Domínio é obrigatório para registro oficial.' },
        { status: 400 }
      );
    }

    // Rejeita parâmetros de cobrança inválidos antes de qualquer chamada externa ao Asaas.
    if (effectiveCycle !== 'monthly' && effectiveCycle !== 'yearly') {
      return checkoutJson(request,
        { error: 'Ciclo de cobrança inválido.' },
        { status: 400 }
      );
    }

    if (!VALID_BILLING_METHODS.has(billingMethod)) {
      return checkoutJson(request,
        { error: 'Forma de pagamento não suportada.' },
        { status: 400 }
      );
    }

    if (!isValidCpfOrCnpj(cpfCnpj)) {
      return checkoutJson(request,
        { error: 'Informe um CPF ou CNPJ válido para emissão da cobrança/assinatura.' },
        { status: 400 }
      );
    }
    const cleanDoc = normalizeDocument(cpfCnpj);

    const isYearly = effectiveCycle === 'yearly';
    const amount = getPlanPrice(plan, effectiveCycle as 'monthly' | 'yearly');
    if (!Number.isFinite(amount) || amount <= 0) {
      return checkoutJson(request,
        { error: 'Valor do plano inválido para cobrança.' },
        { status: 400 }
      );
    }

    // 1. Criar ou localizar o cliente no Asaas
    const customer = await asaasService.createOrUpdateCustomer({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      cpfCnpj: cpfCnpj.trim(),
      phone: phone.trim(),
      companyName: (typeof companyName === 'string' && companyName.trim()) || name.trim(),
      postalCode: typeof body.postalCode === 'string' ? body.postalCode.trim() : undefined,
      address: typeof body.address === 'string' ? body.address.trim() : undefined,
      addressNumber: typeof body.addressNumber === 'string' ? body.addressNumber.trim() : undefined,
      complement: typeof body.complement === 'string' ? body.complement.trim() : undefined,
      province: typeof body.neighborhood === 'string' ? body.neighborhood.trim() : undefined,
      municipalInscription: typeof body.municipalRegistration === 'string' ? body.municipalRegistration.trim() : undefined,
    });

    const hostingRef = plan.module === 'hospedagem' && cleanDomain
      ? buildHostingAffiliateExternalReference(
          plan.id,
          cleanDomain,
          affiliateCategory === 'hosting' ? affiliateCode : null,
          effectiveCycle as 'monthly' | 'yearly'
        )
      : undefined;
    const infraRef = plan.module === 'vps'
      ? `vps:${plan.id}:${cleanDomain || 'gerenciado'}`
      : plan.module === 'dominio' && cleanDomain
        ? `domain:${plan.id}:${cleanDomain}`
        : undefined;
    const description =
      plan.module === 'hospedagem'
        ? `Hospedagem AllLogic - ${plan.name} (${isYearly ? 'Anual' : 'Mensal'})${cleanDomain ? ` - Domínio: ${cleanDomain}` : ''}`
        : plan.module === 'vps'
          ? `Servidor VPS AllLogic - ${plan.name} (${isYearly ? 'Anual' : 'Mensal'})${cleanDomain ? ` - Domínio: ${cleanDomain}` : ''}`
          : plan.module === 'dominio'
            ? `Registro de Domínio AllLogic - ${plan.name} (Anual)${cleanDomain ? ` - Domínio: ${cleanDomain}` : ''}`
            : `Assinatura ${plan.name} (${isYearly ? 'Anual' : 'Mensal'}) - AllLogic Online`;

    // Compra direta de módulo SaaS (sem trial prévio): garante conta + workspace + intenção de checkout
    // para que a confirmação financeira no webhook Asaas ative o acesso automaticamente.
    // Infraestrutura (hospedagem, vps, dominio) segue fluxo próprio sem criar workspace SaaS.
    const isSaasWorkspacePlan = !['hospedagem', 'vps', 'dominio'].includes(plan.module);
    let directIntentId: string | undefined;
    let directTempPassword: string | null = null;
    if (isSaasWorkspacePlan) {
      const cleanEmail = email.trim().toLowerCase();
      const cleanPhone = phone.replace(/\D/g, '');
      const targetCompanyName = (typeof companyName === 'string' && companyName.trim()) || name.trim();
      const baseSlug = targetCompanyName
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || `empresa-${Date.now()}`;

      const directSetup = await withTransaction(async (client) => {
        const existingUser = await client.query(
          `SELECT u.id AS user_id, o.id AS org_id
           FROM auth.users u
           JOIN public.organization_members om ON om.user_id = u.id AND om.role = 'owner'
           JOIN public.organizations o ON o.id = om.organization_id
           WHERE o.slug <> 'alllogic'
             AND (o.cpf_cnpj = $1 OR u.cpf_cnpj = $1 OR LOWER(u.email) = $2)
           ORDER BY CASE WHEN o.cpf_cnpj = $1 THEN 0 WHEN u.cpf_cnpj = $1 THEN 1 ELSE 2 END, o.created_at DESC
           LIMIT 1;`,
          [cleanDoc, cleanEmail]
        );

        let setupUserId: string;
        let setupOrgId: string;
        let generatedPwd: string | null = null;

        if (existingUser.rows[0]) {
          setupUserId = String(existingUser.rows[0].user_id);
          setupOrgId = String(existingUser.rows[0].org_id);
          await client.query(
            `UPDATE public.organizations SET cpf_cnpj = COALESCE(cpf_cnpj, $1), updated_at = NOW() WHERE id = $2;`,
            [cleanDoc, setupOrgId]
          );
          await client.query(
            `UPDATE auth.users SET cpf_cnpj = COALESCE(cpf_cnpj, $1) WHERE id = $2
             AND NOT EXISTS (SELECT 1 FROM auth.users u2 WHERE u2.cpf_cnpj = $1 AND u2.id <> $2);`,
            [cleanDoc, setupUserId]
          );
        } else {
          const userConflict = await client.query(
            `SELECT id FROM auth.users WHERE cpf_cnpj = $1 OR LOWER(email) = $2 LIMIT 1;`,
            [cleanDoc, cleanEmail]
          );
          if (userConflict.rows[0]) {
            throw new Error('Já existe uma conta cadastrada com este CPF/CNPJ ou e-mail. Faça login para contratar.');
          }

          generatedPwd = generateTemporaryPassword();
          const pwdHash = hashPassword(generatedPwd);
          const uRes = await client.query(
            `INSERT INTO auth.users (email, cpf_cnpj, password_hash, name, role, must_change_password)
             VALUES ($1, $2, $3, $4, 'owner', true)
             RETURNING id;`,
            [cleanEmail, cleanDoc, pwdHash, name.trim()]
          );
          setupUserId = String(uRes.rows[0].id);

          let finalSlug = baseSlug;
          const slugCheck = await client.query('SELECT id FROM public.organizations WHERE slug = $1 LIMIT 1;', [finalSlug]);
          if (slugCheck.rows.length > 0) {
            finalSlug = `${baseSlug}-${crypto.randomBytes(3).toString('hex')}`;
          }

          const orgRes = await client.query(
            `INSERT INTO public.organizations (name, slug, category, plan, whatsapp_phone, cpf_cnpj, enabled_modules, affiliate_code)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING id;`,
            [targetCompanyName, finalSlug, plan.module, plan.name, cleanPhone, cleanDoc, getPlanIncludedModules(plan), affiliateCode]
          );
          setupOrgId = String(orgRes.rows[0].id);

          await client.query(
            `INSERT INTO public.organization_members (organization_id, user_id, role)
             VALUES ($1, $2, 'owner')
             ON CONFLICT (organization_id, user_id) DO NOTHING;`,
            [setupOrgId, setupUserId]
          );

          await client.query(
            `INSERT INTO public.leads (organization_id, name, phone, whatsapp, email, status, service_interest)
             VALUES ($1, $2, $3, $3, $4, 'novo', $5);`,
            [setupOrgId, name.trim(), cleanPhone, cleanEmail, `Aguardando Pagamento - ${plan.name}`]
          );
        }

        const intentRes = await client.query(
          `INSERT INTO public.agillex_checkout_intents
             (organization_id, user_id, asaas_customer_id, plan_id, billing_cycle,
              expected_value, expected_currency, affiliate_code, status)
           VALUES ($1, $2, $3, $4, $5, $6, 'BRL', $7, 'creating')
           RETURNING id;`,
          [setupOrgId, setupUserId, customer.id, plan.id, cycle, amount, affiliateCode]
        );
        return { intentId: String(intentRes.rows[0].id), generatedPwd };
      });

      directIntentId = directSetup.intentId;
      directTempPassword = directSetup.generatedPwd;

      if (directTempPassword) {
        try {
          const notifyDirect = (notificationService as unknown as {
            notifyDirectPurchaseCredentials?: (d: {
              customerName: string;
              phone: string;
              email: string;
              planName: string;
              tempPassword: string;
            }) => Promise<boolean>;
          }).notifyDirectPurchaseCredentials;

          if (typeof notifyDirect === 'function') {
            await notifyDirect.call(notificationService, {
              customerName: name.trim(),
              phone: cleanPhone,
              email: cleanEmail,
              planName: plan.name,
              tempPassword: directTempPassword,
            });
          } else {
            await notificationService.notifyTrialWelcome({
              customerName: name.trim(),
              phone: cleanPhone,
              email: cleanEmail,
              planName: `${plan.name} (Aguardando Pagamento)`,
              trialEndDate: new Date().toISOString(),
              tempPassword: directTempPassword,
            });
          }
        } catch (notifyErr) {
          console.warn('[API Checkout] Falha ao enviar credenciais iniciais via WhatsApp:', notifyErr);
        }
      }
    }

    const effectiveExternalRef = hostingRef || infraRef || directIntentId || affiliateExternalReference;

    // 2. Processar de acordo com a forma de pagamento
    if (billingMethod === 'DEBIT_CARD') {
      const today = new Date().toISOString().split('T')[0];
      const payment = await asaasService.createPayment({
        customer: customer.id,
        billingType: 'UNDEFINED',
        value: amount,
        dueDate: today,
        description,
        externalReference: effectiveExternalRef,
      });

      if (directIntentId) {
        await query(
          `UPDATE public.agillex_checkout_intents
           SET status = CASE WHEN status = 'active' THEN status ELSE 'pending' END
           WHERE id = $1;`,
          [directIntentId]
        );
      }

      if (plan.module === 'hospedagem' && cleanDomain) {
        await registerHostingIntentOnCheckout({
          name: name.trim(),
          email: email.trim().toLowerCase(),
          phone: phone.trim(),
          cpfCnpj: cpfCnpj.trim(),
          companyName,
          asaasReferenceId: payment.id,
          domain: cleanDomain,
          billingLabel: 'DEBIT_CARD',
        });
      }

      if (affiliateCode && affiliateCategory) {
        try {
          await registerAffiliatePaymentReference({
            affiliateCode,
            planId: plan.id,
            category: affiliateCategory,
            billingCycle: effectiveCycle as 'monthly' | 'yearly',
            originalAmount: amount,
            paymentId: payment.id,
            manualLeadProtocol,
          });
        } catch (affiliateError) {
          console.error('[API Checkout] Não foi possível persistir a referência de afiliado (Débito):', affiliateError);
        }
      }

      return checkoutJson(request, {
        success: true,
        status: 'pending',
        billingMethod: 'DEBIT_CARD',
        paymentId: payment.id,
        intentId: directIntentId,
        plan: plan.name,
        amount,
        domain: cleanDomain || undefined,
        invoiceUrl: payment.invoiceUrl,
        message: 'Cobrança gerada! Conclua o pagamento no Cartão de Débito pelo checkout seguro Asaas.',
      });
    }
    if (billingMethod === 'CREDIT_CARD') {
      if (!creditCard || !creditCard.number || !creditCard.holderName) {
        return checkoutJson(request,
          { error: 'Dados do cartão de crédito incompletos.' },
          { status: 400 }
        );
      }

      const nextDueDate = new Date().toISOString().split('T')[0];

      const subscription = await asaasService.createSubscription({
        customer: customer.id,
        billingType: 'CREDIT_CARD',
        value: amount,
        nextDueDate,
        cycle: isYearly ? 'YEARLY' : 'MONTHLY',
        description,
        externalReference: effectiveExternalRef,
        creditCard,
        creditCardHolderInfo: {
          name: name.trim(),
          email: email.trim().toLowerCase(),
          cpfCnpj: cpfCnpj.trim(),
          postalCode: typeof body.postalCode === 'string' && body.postalCode.trim() ? body.postalCode.trim() : undefined,
          addressNumber: typeof body.addressNumber === 'string' && body.addressNumber.trim() ? body.addressNumber.trim() : undefined,
          phone: phone.trim(),
        },
      });

      if (directIntentId) {
        await query(
          `UPDATE public.agillex_checkout_intents
           SET asaas_subscription_id = $1,
               status = CASE WHEN status = 'active' THEN status ELSE 'pending' END
           WHERE id = $2;`,
          [subscription.id, directIntentId]
        );
      }

      if (affiliateCode && affiliateCategory) {
        try {
          await registerAffiliatePaymentReference({
            affiliateCode,
            planId: plan.id,
            category: affiliateCategory,
            billingCycle: effectiveCycle as 'monthly' | 'yearly',
            originalAmount: amount,
            subscriptionId: subscription.id,
            manualLeadProtocol,
          });
        } catch (affiliateError) {
          console.error('[API Checkout] Não foi possível persistir a referência de afiliado da assinatura:', affiliateError);
        }
      }

      // Se for plano de hospedagem, assina a intencao de provisionamento e tenta
      // ativar no WHM. A assinatura Asaas e criada acima (confirmacao financeira
      // preservada) e o provisionamento eh registrado ANTES da chamada ao WHM.
      // O registro so eh marcado como concluido apos a confirmacao real do WHM
      // e da persistência no banco. Falhas nao tornam a assinatura inativa.
      let provisioning: Omit<WhmAccountResult, 'rawResponse'> | null = null;
      let provisioningStatus: 'pending' | 'active' | 'failed' = 'pending';
      let hostingAccountId: string | null = null;

      if (plan.module === 'hospedagem' && cleanDomain) {
        try {
          const organization = await hostingProvisioningService.resolveOrCreateCheckoutOrganization({
            name: name.trim(),
            email: email.trim().toLowerCase(),
            phone: phone.trim(),
            cpfCnpj: cpfCnpj.trim(),
            companyName,
          });

          const intent = await hostingProvisioningService.registerIntent({
            organizationId: organization.id,
            asaasSubscriptionId: subscription.id,
            domain: cleanDomain,
          });
          hostingAccountId = intent.id;

          // Ja provisionado com sucesso anteriormente: reusa (idempotencia do Hub).
          if (intent.status === 'active') {
            provisioning = {
              success: true,
              alreadyExists: true,
              domain: intent.domain,
              username: intent.username ?? '',
              password: '',
              cpanelUrl: intent.cpanel_url ?? `https://${process.env.WHM_HOST}:2083`,
              serverIp: intent.server_ip ?? '',
              nameservers: [],
              package: intent.package ?? '',
              message: 'Conta cPanel ja existente (provisionamento idempotente).',
            };
            provisioningStatus = 'active';
          } else {
            const whmResult = await whmService.createAccount({
              domain: cleanDomain,
              contactemail: email.trim().toLowerCase(),
              planId: plan.id,
              customerName: name.trim(),
            });
            provisioning = sanitizeProvisioning(whmResult);

            const persisted = await hostingProvisioningService.markProvisioned({
              hostingAccountId: intent.id,
              domain: cleanDomain,
              username: whmResult.username,
              package: whmResult.package,
              serverIp: whmResult.serverIp,
              cpanelUrl: whmResult.cpanelUrl,
            });
            if (!persisted) {
              // WHM criou a conta, mas o banco nao conseguiu persistir:
              // falha parcial, registro permanece recuperavel.
              throw new Error('Provisionamento WHM concluido, mas falha ao persistir o resultado.');
            }
            provisioningStatus = 'active';

            // Disparar notificacao operacional da equipe AllLogic e boas-vindas ao cliente
            await notificationService.notifyNewHostingOrder({
              customerName: name.trim(),
              companyName,
              cpfCnpj: cpfCnpj.trim(),
              email: email.trim().toLowerCase(),
              phone: phone.trim(),
              domain: cleanDomain,
              planName: plan.name,
              cycle,
              amount,
              billingMethod: 'Cartão de Crédito',
              provisioning: whmResult,
            });
          }
        } catch (provisionErr: unknown) {
          console.error('[API Checkout] Erro no provisionamento WHM pós-cartão:', provisionErr);
          if (hostingAccountId) {
            try {
              await hostingProvisioningService.markFailed({
                hostingAccountId,
                domain: cleanDomain,
                errorCategory: categorizeProvisioningError(provisionErr),
              });
            } catch {
              // Persistir a falha nao deve quebrar a resposta financeira.
            }
          }
          // Nao marcar como ativo: a confirmacao financeira (assinatura Asaas)
          // eh preservada, mas a hospedagem nao esta confirmada. Recuperacao fica
          // por conta do trabalhador de outbox.
          provisioningStatus = 'failed';
        }
      }

      if (plan.module === 'vps' || plan.module === 'dominio') {
        try {
          const notifyInfra = (notificationService as unknown as {
            notifyNewInfraOrder?: (d: {
              kind: 'vps' | 'dominio';
              customerName: string;
              companyName?: string;
              cpfCnpj: string;
              email: string;
              phone: string;
              planName: string;
              cycle: string;
              amount: number;
              billingMethod: string;
              domain?: string;
            }) => Promise<void>;
          }).notifyNewInfraOrder;
          if (typeof notifyInfra === 'function') {
            await notifyInfra.call(notificationService, {
              kind: plan.module,
              customerName: name.trim(),
              companyName,
              cpfCnpj: cpfCnpj.trim(),
              email: email.trim().toLowerCase(),
              phone: phone.trim(),
              planName: plan.name,
              cycle: effectiveCycle,
              amount,
              billingMethod: 'Cartão de Crédito',
              domain: cleanDomain || undefined,
            });
          }
        } catch (infraNotifyErr) {
          console.warn('[API Checkout] Falha ao notificar pedido de infra:', infraNotifyErr);
        }
      }

      return checkoutJson(request, {
        success: true,
        status: provisioningStatus === 'active' ? 'active' : 'pending',
        billingMethod: 'CREDIT_CARD',
        subscriptionId: subscription.id,
        plan: plan.name,
        amount,
        domain: cleanDomain || undefined,
        provisioning,
        provisioningStatus,
        hostingAccountId,
        message:
          plan.module === 'dominio'
            ? 'Assinatura/pedido de domínio registrado! Nossa equipe iniciará o registro oficial no seu CPF/CNPJ e enviará a confirmação via WhatsApp.'
            : plan.module === 'vps'
              ? 'Assinatura de servidor VPS registrada! Nossa equipe técnica iniciará o provisionamento e enviará os acessos via WhatsApp.'
              : provisioningStatus === 'active'
                ? 'Assinatura confirmada e sua hospedagem foi ativada com sucesso!'
                : provisioningStatus === 'failed'
                  ? 'Assinatura confirmada. A provisão da hospedagem falhou e sera reintentada automaticamente.'
                  : 'Assinatura registrada! A liberação do acesso ocorre após confirmação do pagamento pelo Asaas.',
      });
    }

    if (billingMethod === 'PIX') {
      const today = new Date().toISOString().split('T')[0];

      const payment = await asaasService.createPayment({
        customer: customer.id,
        billingType: 'PIX',
        value: amount,
        dueDate: today,
        description,
        externalReference: effectiveExternalRef,
      });

      if (directIntentId) {
        await query(
          `UPDATE public.agillex_checkout_intents
           SET status = CASE WHEN status = 'active' THEN status ELSE 'pending' END
           WHERE id = $1;`,
          [directIntentId]
        );
      }

      if (affiliateCode && affiliateCategory) {
        try {
          await registerAffiliatePaymentReference({
            affiliateCode,
            planId: plan.id,
            category: affiliateCategory,
            billingCycle: effectiveCycle as 'monthly' | 'yearly',
            originalAmount: amount,
            paymentId: payment.id,
            manualLeadProtocol,
          });
        } catch (affiliateError) {
          console.error('[API Checkout] Não foi possível persistir a referência de afiliado do pagamento PIX:', affiliateError);
        }
      }

      // Plano de hospedagem: registra a intencao de provisionamento associada ao
      // pagamento Asaas para que o webhook/outbox possa provisionar apos a
      // confirmacao financeira, sem marcar a assinatura como ativa antes disso.
      if (plan.module === 'hospedagem' && cleanDomain) {
        await registerHostingIntentOnCheckout({
          name: name.trim(),
          email: email.trim().toLowerCase(),
          phone: phone.trim(),
          cpfCnpj: cpfCnpj.trim(),
          companyName,
          asaasReferenceId: payment.id,
          domain: cleanDomain,
          billingLabel: 'PIX',
        });
      }

      const qr = await asaasService.getPixQrCode(payment.id);
      const statusToken =
        plan.module === 'hospedagem' && cleanDomain
          ? createCheckoutStatusToken({
              paymentId: payment.id,
              domain: cleanDomain,
              planId: plan.id,
              email: email.trim().toLowerCase(),
              cycle: isYearly ? 'yearly' : 'monthly',
            })
          : undefined;

      return checkoutJson(request, {
        success: true,
        status: 'pending',
        billingMethod: 'PIX',
        paymentId: payment.id,
        statusToken,
        plan: plan.name,
        planId: plan.id,
        domain: cleanDomain || undefined,
        amount,
        qrCodeBase64: qr.encodedImage,
        copyPaste: qr.payload,
        expirationDate: qr.expirationDate,
        message: 'Código PIX gerado com sucesso! Realize o pagamento para ativar instantaneamente.',
      });
    }

    if (billingMethod === 'BOLETO') {
      const dueDate = new Date();
      dueDate.setDate(dueDate.getDate() + 3);
      const dueDateStr = dueDate.toISOString().split('T')[0];

      const payment = await asaasService.createPayment({
        customer: customer.id,
        billingType: 'BOLETO',
        value: amount,
        dueDate: dueDateStr,
        description,
        externalReference: effectiveExternalRef,
      });

      if (directIntentId) {
        await query(
          `UPDATE public.agillex_checkout_intents
           SET status = CASE WHEN status = 'active' THEN status ELSE 'pending' END
           WHERE id = $1;`,
          [directIntentId]
        );
      }

      if (plan.module === 'hospedagem' && cleanDomain) {
        await registerHostingIntentOnCheckout({
          name: name.trim(),
          email: email.trim().toLowerCase(),
          phone: phone.trim(),
          cpfCnpj: cpfCnpj.trim(),
          companyName,
          asaasReferenceId: payment.id,
          domain: cleanDomain,
          billingLabel: 'BOLETO',
        });
      }

      if (affiliateCode && affiliateCategory) {
        try {
          await registerAffiliatePaymentReference({
            affiliateCode,
            planId: plan.id,
            category: affiliateCategory,
            billingCycle: effectiveCycle as 'monthly' | 'yearly',
            originalAmount: amount,
            paymentId: payment.id,
            manualLeadProtocol,
          });
        } catch (affiliateError) {
          console.error('[API Checkout] Não foi possível persistir a referência de afiliado do boleto:', affiliateError);
        }
      }

      return checkoutJson(request, {
        success: true,
        status: 'pending',
        billingMethod: 'BOLETO',
        paymentId: payment.id,
        plan: plan.name,
        amount,
        domain: cleanDomain || undefined,
        bankSlipUrl: payment.bankSlipUrl,
        invoiceUrl: payment.invoiceUrl,
        message: 'Boleto bancário gerado com sucesso!',
      });
    }

    return checkoutJson(request,
      { error: 'Forma de pagamento não suportada.' },
      { status: 400 }
    );
  } catch (error: unknown) {
    console.error('[API Checkout] Erro no processamento:', error);
    return checkoutJson(request,
      { error: error instanceof Error ? error.message : 'Erro interno ao processar pagamento.' },
      { status: 500 }
    );
  }
}
