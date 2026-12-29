import { NextRequest, NextResponse } from 'next/server';
import { query, withTransaction } from '@/lib/db';
import { generateTemporaryPassword, hashPassword, SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/auth';
import { ensureAgendaTables } from '@/lib/agenda-db';

function getModules(category: string | null, slug: string, plan?: string | null, enabledModules?: string[] | null) {
  // O workspace master AllLogic possui todos os módulos para gestão corporativa
  if (slug === 'alllogic') {
    return { agenda: true, atendimento: true, crm: true, cobranca: true, reputacao: true, ged: true };
  }

  // 1. Prioridade absoluta para módulos habilitados individualmente pelo cliente ou admin
  if (Array.isArray(enabledModules) && enabledModules.length > 0) {
    const list = enabledModules.map((m) => String(m).toLowerCase().trim());
    const isCombo = list.includes('combo') || list.includes('all') || list.includes('enterprise');
    if (isCombo) {
      return { agenda: true, atendimento: true, crm: true, cobranca: true, reputacao: true, ged: true };
    }
    return {
      agenda: list.includes('agenda'),
      atendimento: list.includes('atendimento') || list.includes('atende'),
      crm: list.includes('crm') || list.includes('atendimento') || list.includes('atende'),
      cobranca: list.includes('cobranca') || list.includes('cobrança'),
      reputacao: list.includes('reputacao') || list.includes('reputação'),
      ged: list.includes('ged'),
    };
  }

  const p = (plan || '').toLowerCase();
  const c = (category || '').toLowerCase();

  // Combo Agillex Destrava (Atende + Agenda + CRM + Reputação, sem Cobrança/Pay)
  if (c === 'destrava' || p.includes('destrava')) {
    return {
      agenda: true,
      atendimento: true,
      crm: true,
      cobranca: false,
      reputacao: true,
      ged: false,
    };
  }

  // Agillex Atende Combo (Atende + Agenda + CRM)
  if (p.includes('atende combo')) {
    return {
      agenda: true,
      atendimento: true,
      crm: true,
      cobranca: false,
      reputacao: false,
      ged: false,
    };
  }

  // Verifica se é plano combo (Combo Hub Pro: Atende + Agenda + CRM + Cobrança)
  const isCombo = c === 'combo' || /\b(combo|hub|unificado)\b/i.test(p);

  if (isCombo) {
    return { agenda: true, atendimento: true, crm: true, cobranca: true, reputacao: false, ged: false };
  }

  // Se contratou exclusivamente Agillex Agenda (ou slug salao-bonitao)
  if (c === 'agenda' || p.includes('agenda') || slug === 'salao-bonitao') {
    return {
      agenda: true,
      atendimento: false,
      crm: false,
      cobranca: false,
      reputacao: false,
      ged: false,
    };
  }

  // Se contratou exclusivamente Agillex Atende
  if (c === 'atendimento' || p.includes('atende')) {
    return {
      agenda: false,
      atendimento: true,
      crm: true, // Atendimento usa CRM Kanban para leads do WhatsApp
      cobranca: false,
      reputacao: false,
      ged: false,
    };
  }

  // Se contratou exclusivamente Cobrança
  if (c === 'cobranca' || p.includes('cobranca') || p.includes('cobrança')) {
    return {
      agenda: false,
      atendimento: false,
      crm: false,
      cobranca: true,
      reputacao: false,
      ged: false,
    };
  }

  // Se contratou exclusivamente Reputação
  if (c === 'reputacao' || p.includes('reputacao') || p.includes('reputação')) {
    return {
      agenda: false,
      atendimento: false,
      crm: false,
      cobranca: false,
      reputacao: true,
      ged: false,
    };
  }

  // Se contratou exclusivamente GED
  if (c === 'ged' || p.includes('ged')) {
    return {
      agenda: false,
      atendimento: false,
      crm: false,
      cobranca: false,
      reputacao: false,
      ged: true,
    };
  }

  // Fallback padrão seguro para Agenda única
  return {
    agenda: true,
    atendimento: false,
    crm: false,
    cobranca: false,
    reputacao: false,
    ged: false,
  };
}

export async function GET(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const user = token ? await verifySessionToken(token) : null;
  if (!user?.userId || !user.role) {
    return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  }

  try {
    const userRes = await query(
      `SELECT id, role FROM auth.users WHERE id = $1 LIMIT 1;`,
      [user.userId]
    );
    const dbUser = userRes.rows[0];
    if (!dbUser) {
      return NextResponse.json({ error: 'Sessão inválida.' }, { status: 401 });
    }

    await ensureAgendaTables();
    const isSuperAdmin = dbUser.role === 'super_admin';
    const isAgencyAdmin = dbUser.role === 'agency_admin';
    const organizationsRes = isSuperAdmin
      ? await query(
          `SELECT o.id, o.name, o.slug, o.category, o.plan, o.whatsapp_phone,
                  o.whatsapp_status, o.ai_active, o.created_at, o.enabled_modules,
                  o.parent_partner_id, o.monthly_price_cents,
                  pb.brand_name, pb.brand_subtitle, pb.logo_url, pb.primary_color, pb.custom_domain,
                  COUNT(DISTINCT l.id)::int AS total_leads,
                  BOOL_OR(l.service_interest LIKE 'Trial 14 dias - %') AS is_trial
           FROM public.organizations o
           LEFT JOIN public.partner_branding pb ON pb.organization_id = COALESCE(o.parent_partner_id, o.id)
           LEFT JOIN public.leads l ON l.organization_id = o.id
           GROUP BY o.id, pb.organization_id
           ORDER BY CASE WHEN o.slug = 'alllogic' THEN 0 ELSE 1 END, o.name;`
        )
      : isAgencyAdmin
      ? await query(
          `SELECT o.id, o.name, o.slug, o.category, o.plan, o.whatsapp_phone,
                  o.whatsapp_status, o.ai_active, o.created_at, o.enabled_modules,
                  o.parent_partner_id, o.monthly_price_cents,
                  pb.brand_name, pb.brand_subtitle, pb.logo_url, pb.primary_color, pb.custom_domain,
                  COUNT(DISTINCT l.id)::int AS total_leads,
                  BOOL_OR(l.service_interest LIKE 'Trial 14 dias - %') AS is_trial
           FROM public.organizations o
           LEFT JOIN public.partner_branding pb ON pb.organization_id = COALESCE(o.parent_partner_id, o.id)
           LEFT JOIN public.leads l ON l.organization_id = o.id
           WHERE o.id IN (SELECT organization_id FROM public.organization_members WHERE user_id = $1)
              OR o.parent_partner_id IN (SELECT organization_id FROM public.organization_members WHERE user_id = $1)
           GROUP BY o.id, pb.organization_id
           ORDER BY CASE WHEN o.parent_partner_id IS NULL THEN 0 ELSE 1 END, o.name;`,
          [user.userId]
        )
      : await query(
          `SELECT o.id, o.name, o.slug, o.category, o.plan, o.whatsapp_phone,
                  o.whatsapp_status, o.ai_active, o.created_at, o.enabled_modules,
                  o.parent_partner_id, o.monthly_price_cents,
                  pb.brand_name, pb.brand_subtitle, pb.logo_url, pb.primary_color, pb.custom_domain,
                  COUNT(DISTINCT l.id)::int AS total_leads,
                  BOOL_OR(l.service_interest LIKE 'Trial 14 dias - %') AS is_trial
           FROM public.organization_members om
           JOIN public.organizations o ON o.id = om.organization_id
           LEFT JOIN public.partner_branding pb ON pb.organization_id = COALESCE(o.parent_partner_id, o.id)
           LEFT JOIN public.leads l ON l.organization_id = o.id
           WHERE om.user_id = $1
           GROUP BY o.id, pb.organization_id
           ORDER BY o.name;`,
          [user.userId]
        );

    const organizations = organizationsRes.rows.map((row: any) => {
      const isTrial = row.slug !== 'alllogic' && Boolean(row.is_trial);
      let trialEndsAt: string | null = null;
      if (isTrial && row.created_at) {
        const end = new Date(row.created_at);
        if (!Number.isNaN(end.getTime())) {
          end.setDate(end.getDate() + 14);
          trialEndsAt = end.toISOString();
        }
      }
      return {
        id: row.id as string,
        name: row.name as string,
        slug: row.slug as string,
        category: row.category || '',
        plan: row.plan || 'Starter',
        logoColor: row.primary_color || (row.slug === 'alllogic' ? '#1F6FFF' : '#F59E0B'),
        whatsappPhone: row.whatsapp_phone || '',
        whatsappStatus: row.whatsapp_status || 'disconnected',
        aiActive: Boolean(row.ai_active),
        totalLeads: Number(row.total_leads || 0),
        createdAt: row.created_at,
        enabledModules: row.enabled_modules || null,
        parentPartnerId: row.parent_partner_id || null,
        monthlyPriceCents: Number(row.monthly_price_cents || 0),
        branding: {
          brandName: row.brand_name || 'Agillex',
          brandSubtitle: row.brand_subtitle || 'Ecossistema',
          logoUrl: row.logo_url || '',
          primaryColor: row.primary_color || '#1F6FFF',
          customDomain: row.custom_domain || '',
        },
        isTrial,
        trialEndsAt,
        modules: getModules(row.category, row.slug, row.plan, row.enabled_modules),
      };
    });

    return NextResponse.json({ success: true, organizations });
  } catch (error) {
    console.error('[Organizations API] Falha ao carregar workspaces:', error);
    return NextResponse.json({ error: 'Não foi possível carregar as empresas.' }, { status: 500 });
  }
}

function resolvePlanDefaults(plan: string, fallbackCategory?: string | null): { category: string; enabledModules: string[] } {
  const p = plan.toLowerCase();
  if (p.includes('destrava')) {
    return { category: 'Destrava', enabledModules: ['agenda', 'atendimento', 'crm', 'reputacao'] };
  }
  if (p.includes('atende combo')) {
    return { category: 'Atendimento', enabledModules: ['agenda', 'atendimento', 'crm'] };
  }
  if (p.includes('hub') || p.includes('combo') || p.includes('unificado')) {
    return { category: 'Combo', enabledModules: ['agenda', 'atendimento', 'crm', 'cobranca'] };
  }
  if (p.includes('agenda')) {
    return { category: 'Agenda', enabledModules: ['agenda'] };
  }
  if (p.includes('atende')) {
    return { category: 'Atendimento', enabledModules: ['atendimento', 'crm'] };
  }
  if (p.includes('cobranca') || p.includes('cobrança')) {
    return { category: 'Cobranca', enabledModules: ['cobranca'] };
  }
  if (p.includes('reputacao') || p.includes('reputação')) {
    return { category: 'Reputacao', enabledModules: ['reputacao'] };
  }
  if (p.includes('ged')) {
    return { category: 'GED', enabledModules: ['ged'] };
  }
  return { category: String(fallbackCategory || 'Combo').trim() || 'Combo', enabledModules: ['agenda', 'atendimento', 'crm', 'cobranca'] };
}

export async function POST(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const user = token ? await verifySessionToken(token) : null;
  if (!user?.userId || !user.role) {
    return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  }

  try {
    const userRes = await query(
      `SELECT id, role FROM auth.users WHERE id = $1 LIMIT 1;`,
      [user.userId]
    );
    const role = userRes.rows[0]?.role;
    if (role !== 'super_admin' && role !== 'agency_admin') {
      return NextResponse.json(
        { error: 'Apenas administradores ou parceiros White Label podem criar sub-clientes.' },
        { status: 403 }
      );
    }

    const body = await request.json();
    const name = String(body.name || '').trim();
    const plan = String(body.plan || 'Pro').trim() || 'Pro';
    const resolved = resolvePlanDefaults(plan, body.category);
    const category = resolved.category;
    const enabledModules = resolved.enabledModules;
    const clientEmail = String(body.clientEmail || '').trim().toLowerCase();
    const clientName = String(body.clientName || name).trim();
    const monthlyPrice = Number(body.monthlyPrice || 0);
    const monthlyPriceCents = Number.isFinite(monthlyPrice) && monthlyPrice >= 0 ? Math.round(monthlyPrice * 100) : 0;
    if (!name) {
      return NextResponse.json({ error: 'Nome da empresa é obrigatório.' }, { status: 400 });
    }
    if (clientEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)) {
      return NextResponse.json({ error: 'E-mail de acesso do cliente inválido.' }, { status: 400 });
    }
    if (clientEmail) {
      const existing = await query(`SELECT id FROM auth.users WHERE LOWER(email) = $1 LIMIT 1;`, [clientEmail]);
      if (existing.rows.length > 0) {
        return NextResponse.json({ error: 'Já existe um usuário cadastrado com este e-mail.' }, { status: 409 });
      }
    }

    const baseSlug = name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'cliente';
    const slug = `${baseSlug}-${Math.floor(1000 + Math.random() * 9000)}`;

    let parentPartnerId: string | null = null;
    let customDomain = '';
    if (role === 'agency_admin') {
      const parentRes = await query(
        `SELECT om.organization_id, pb.custom_domain
         FROM public.organization_members om
         LEFT JOIN public.partner_branding pb ON pb.organization_id = om.organization_id
         WHERE om.user_id = $1
         ORDER BY om.created_at ASC LIMIT 1;`,
        [user.userId]
      );
      parentPartnerId = parentRes.rows[0]?.organization_id || null;
      customDomain = String(parentRes.rows[0]?.custom_domain || '').trim();
      if (!parentPartnerId) {
        return NextResponse.json({ error: 'Workspace principal do parceiro não encontrado.' }, { status: 403 });
      }
    } else if (body.parentPartnerId) {
      parentPartnerId = String(body.parentPartnerId);
    }

    let temporaryPassword = '';
    const row = await withTransaction(async (tx) => {
      const insertRes = await tx.query(
        `INSERT INTO public.organizations (
           name, slug, category, plan, whatsapp_phone, whatsapp_status, ai_active,
           enabled_modules, parent_partner_id, monthly_price_cents
         ) VALUES ($1, $2, $3, $4, '', 'disconnected', true, $5::jsonb, $6::uuid, $7)
         RETURNING id, name, slug, category, plan, created_at, parent_partner_id, monthly_price_cents;`,
        [name, slug, category, plan, JSON.stringify(enabledModules), parentPartnerId, monthlyPriceCents]
      );
      const createdOrg = insertRes.rows[0];

      if (clientEmail) {
        temporaryPassword = generateTemporaryPassword();
        const passwordHash = hashPassword(temporaryPassword);
        const uRes = await tx.query(
          `INSERT INTO auth.users (email, name, password_hash, role, must_change_password)
           VALUES ($1, $2, $3, 'member', true)
           RETURNING id;`,
          [clientEmail, clientName || name, passwordHash]
        );
        await tx.query(
          `INSERT INTO public.organization_members (organization_id, user_id, role)
           VALUES ($1::uuid, $2::uuid, 'owner');`,
          [createdOrg.id, uRes.rows[0].id]
        );
      }
      return createdOrg;
    });

    const loginBase = customDomain ? `https://${customDomain}` : 'https://hub.agillex.com.br';
    return NextResponse.json({
      success: true,
      clientCredentials: clientEmail
        ? { email: clientEmail, temporaryPassword, loginUrl: `${loginBase}/login` }
        : null,
      organization: {
        id: row.id,
        name: row.name,
        slug: row.slug,
        category: row.category,
        plan: row.plan,
        logoColor: '#1F6FFF',
        whatsappPhone: '',
        whatsappStatus: 'disconnected',
        aiActive: true,
        totalLeads: 0,
        createdAt: row.created_at,
        parentPartnerId: row.parent_partner_id || null,
        monthlyPriceCents: Number(row.monthly_price_cents || 0),
        modules: getModules(row.category, row.slug, row.plan, enabledModules),
      },
    });
  } catch (error) {
    console.error('[Organizations POST] Erro ao criar sub-cliente:', error);
    return NextResponse.json({ error: 'Erro interno ao criar sub-cliente.' }, { status: 500 });
  }
}
