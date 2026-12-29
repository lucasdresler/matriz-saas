import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { optionalEnv } from '@/lib/env';
import { assertPlanEntitlement } from '@/lib/plan-entitlements';
import { sendTenantWhatsAppText } from '@/lib/evolution';
import {
  assertSessionAndOrganization,
  authErrorResponse,
  extractOrgIdFromBody,
} from '@/lib/authz';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { org } = await assertSessionAndOrganization(request, extractOrgIdFromBody(body));
    const entitlements = await assertPlanEntitlement(org.organizationId, 'reputacao');

    const { customerName, customerPhone, serviceName } = body;
    if (typeof customerPhone !== 'string' || customerPhone.replace(/\D/g, '').length < 8) {
      return NextResponse.json({ error: 'WhatsApp válido do cliente é obrigatório' }, { status: 400 });
    }

    if (!entitlements.isMaster) {
      const cntRes = await query(
        `SELECT COUNT(*)::int AS total
         FROM public.reputacao_feedbacks
         WHERE organization_id = $1::uuid AND created_at >= date_trunc('month', NOW());`,
        [org.organizationId]
      );
      if (Number(cntRes.rows[0]?.total ?? 0) >= entitlements.quotas.reputacaoMonthlyLimit) {
        return NextResponse.json(
          { error: `Limite mensal de ${entitlements.quotas.reputacaoMonthlyLimit} pesquisas atingido neste plano.` },
          { status: 403 }
        );
      }
    }

    const cfgRes = await query(
      `SELECT business_name FROM public.reputacao_configs WHERE organization_id = $1::uuid LIMIT 1;`,
      [org.organizationId]
    ).catch(() => ({ rows: [] as Array<{ business_name?: string }> }));

    const orgNameRes = await query(
      `SELECT name FROM public.organizations WHERE id = $1::uuid LIMIT 1;`,
      [org.organizationId]
    ).catch(() => ({ rows: [] as Array<{ name?: string }> }));

    const businessName = cfgRes.rows[0]?.business_name || orgNameRes.rows[0]?.name || 'Nossa Empresa';
    const cleanName = typeof customerName === 'string' && customerName.trim() ? customerName.trim() : 'Cliente';
    const cleanService = typeof serviceName === 'string' && serviceName.trim() ? serviceName.trim() : 'Atendimento';
    const surveyToken = crypto.randomBytes(18).toString('base64url');
    const appBase = (optionalEnv('APP_URL_BASE') || 'https://hub.agillex.com.br').replace(/\/+$/, '');
    const surveyLink = `${appBase}/avaliar/${surveyToken}`;

    const message = `Olá, *${cleanName}*! Tudo bem? Aqui é da equipe da *${businessName}*. 👋

Agradecemos pela confiança referente a *${cleanService}*!

De 1 a 5 estrelas ⭐, como você avalia sua experiência conosco?

Responda apenas o número de *1 a 5* aqui no WhatsApp ou avalie em 10 segundos pelo link:
👉 ${surveyLink}`;

    await query(
      `INSERT INTO public.reputacao_feedbacks (
         organization_id, customer_name, customer_phone, rating, comment, status, service_name, survey_token
       ) VALUES ($1::uuid, $2, $3, 5, '', 'aguardando_resposta', $4, $5);`,
      [org.organizationId, cleanName.slice(0, 255), customerPhone.slice(0, 50), cleanService.slice(0, 255), surveyToken]
    );

    const delivered = await sendTenantWhatsAppText(org.organizationId, customerPhone, message);

    return NextResponse.json({
      success: true,
      delivered,
      surveyLink,
      message,
      feedback: delivered
        ? 'Pesquisa de satisfação disparada no WhatsApp com link rastreável!'
        : 'Pesquisa registrada com link público (Evolution API não conectada nesta org).',
    });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    if ((error as { statusCode?: number })?.statusCode) {
      return NextResponse.json(
        { error: (error as Error).message },
        { status: (error as { statusCode: number }).statusCode }
      );
    }
    console.error('[API Reputacao Survey] Erro:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro interno' },
      { status: 500 }
    );
  }
}
