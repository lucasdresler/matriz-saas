import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { assertSession, authErrorResponse } from '@/lib/authz';
import { getOrganizationEntitlements } from '@/lib/plan-entitlements';

const ALLOWED_MODULES = new Set([
  'agenda',
  'atendimento',
  'crm',
  'cobranca',
  'reputacao',
  'ged',
]);

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  try {
    const session = await assertSession(request);

    const body = await request.json();
    const { orgId, module: targetModule, enabled } = body;

    if (typeof orgId !== 'string' || !UUID_REGEX.test(orgId) || typeof targetModule !== 'string' || !targetModule.trim()) {
      return NextResponse.json({ error: 'Organização e módulo válidos são obrigatórios.' }, { status: 400 });
    }

    const modKey = targetModule.toLowerCase().trim();
    if (!ALLOWED_MODULES.has(modKey)) {
      return NextResponse.json({ error: 'Módulo informado não é permitido.' }, { status: 400 });
    }

    // Valida papel real no banco (nunca confia em claim estática do cookie)
    const userRes = await query(
      `SELECT role FROM auth.users WHERE id = $1 LIMIT 1;`,
      [session.userId]
    );
    if (userRes.rows.length === 0) {
      return NextResponse.json({ error: 'Usuário não encontrado.' }, { status: 401 });
    }
    const isSuperAdmin = userRes.rows[0].role === 'super_admin';

    const memberCheck = await query(
      `SELECT om.role, o.id, o.name, o.slug, o.created_at, o.category, o.plan, o.enabled_modules
       FROM public.organizations o
       LEFT JOIN public.organization_members om ON om.organization_id = o.id AND om.user_id = $1
       WHERE o.id = $2
       LIMIT 1;`,
      [session.userId, orgId]
    );

    if (memberCheck.rows.length === 0) {
      return NextResponse.json({ error: 'Organização não encontrada.' }, { status: 404 });
    }

    const org = memberCheck.rows[0];
    if (!isSuperAdmin && !['owner', 'admin'].includes(String(org.role || ''))) {
      return NextResponse.json({ error: 'Permissão negada para gerenciar módulos desta organização.' }, { status: 403 });
    }

    // Regra de acesso:
    // 1. Clientes pagantes (assinatura ativa) NÃO ficam bloqueados após 14 dias.
    // 2. Trials expirados (> 14 dias sem assinatura ativa) ficam bloqueados.
    // 3. Não-super_admins não podem habilitar módulos fora do plano contratado.
    const entitlements = await getOrganizationEntitlements(orgId);
    const isActiveSubscriber = Boolean(entitlements?.isActiveSubscriber);
    const orgCreatedAt = new Date(org.created_at);
    const diffDays = (Date.now() - orgCreatedAt.getTime()) / (1000 * 60 * 60 * 24);
    const isTrialExpired = !isActiveSubscriber && (entitlements ? entitlements.isTrialExpired : diffDays >= 14);

    if (isTrialExpired && !isSuperAdmin && org.slug !== 'alllogic') {
      const expirationDate = new Date(orgCreatedAt.getTime() + 14 * 24 * 60 * 60 * 1000);
      return NextResponse.json({
        error: `O período de testes gratuito de 14 dias encerrou em ${expirationDate.toLocaleDateString('pt-BR')}. Acesse os Planos para contratar uma assinatura definitiva.`,
        expired: true,
      }, { status: 403 });
    }

    if (
      enabled &&
      !isSuperAdmin &&
      org.slug !== 'alllogic' &&
      entitlements &&
      !entitlements.allowedModules.includes(modKey)
    ) {
      return NextResponse.json(
        {
          error: `O módulo '${modKey}' não faz parte do plano atual (${entitlements.planName || entitlements.category}). Faça upgrade para desbloquear.`,
          upgradeRequired: true,
        },
        { status: 403 }
      );
    }

    // Determina a lista base de módulos
    let currentModules: string[] = Array.isArray(org.enabled_modules) && org.enabled_modules.length > 0
      ? [...org.enabled_modules]
      : [];

    if (currentModules.length === 0) {
      if (org.category === 'combo') {
        currentModules = ['agenda', 'atendimento', 'crm', 'cobranca'];
      } else if (org.category === 'destrava') {
        currentModules = ['agenda', 'atendimento', 'crm', 'reputacao'];
      } else if (org.category === 'agenda' || org.slug === 'salao-bonitao') {
        currentModules = ['agenda'];
      } else if (org.category) {
        currentModules = [org.category];
      } else {
        currentModules = ['agenda'];
      }
    }

    if (enabled) {
      if (!currentModules.includes(modKey)) {
        currentModules.push(modKey);
      }
      if (modKey === 'atendimento' && !currentModules.includes('crm')) {
        currentModules.push('crm');
      }
    } else {
      currentModules = currentModules.filter((m) => m !== modKey);
    }

    await query(
      `UPDATE public.organizations
       SET enabled_modules = $1, updated_at = NOW()
       WHERE id = $2;`,
      [currentModules, orgId]
    );

    // Registra o evento de ativação no histórico de leads/auditoria
    await query(
      `INSERT INTO public.leads (organization_id, name, phone, email, status, service_interest)
       VALUES ($1, $2, '0000000000', $3, 'qualificado', $4);`,
      [
        orgId,
        session.email || 'Cliente',
        session.email || 'cliente@agillex.com.br',
        `Módulo ${modKey.toUpperCase()} ${enabled ? 'ativado' : 'desativado'} pelo cliente no painel`,
      ]
    );

    return NextResponse.json({
      success: true,
      enabledModules: currentModules,
      message: `Módulo ${targetModule} ${enabled ? 'ativado' : 'desativado'} com sucesso!`,
    });
  } catch (error) {
    if ((error as Error)?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[Organizations Modules API] Falha ao atualizar módulos:', error);
    return NextResponse.json({ error: 'Falha interna ao atualizar módulos.' }, { status: 500 });
  }
}
