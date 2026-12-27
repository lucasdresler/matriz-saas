import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { syncPartnerTraefikRoute } from '@/lib/traefik-routes';
import {
  assertSessionAndOrganization,
  authErrorResponse,
  extractOrgIdFromBody,
  extractOrgIdFromQuery,
} from '@/lib/authz';

function sanitizeColor(color: unknown): string {
  const s = typeof color === 'string' ? color.trim() : '';
  return /^#[0-9A-Fa-f]{6}$/.test(s) ? s : '#1F6FFF';
}

export async function GET(req: NextRequest) {
  try {
    const { org } = await assertSessionAndOrganization(
      req,
      extractOrgIdFromQuery(new URL(req.url))
    );

    const res = await query(
      `SELECT pb.organization_id, pb.brand_name, pb.brand_subtitle, pb.logo_url, pb.primary_color, pb.custom_domain, pb.updated_at
       FROM public.organizations o
       LEFT JOIN public.partner_branding pb ON pb.organization_id = COALESCE(o.parent_partner_id, o.id)
       WHERE o.id = $1::uuid
       LIMIT 1;`,
      [org.organizationId]
    );

    const row = res.rows[0];
    return NextResponse.json({
      success: true,
      branding: {
        brandName: row?.brand_name || 'Agillex',
        brandSubtitle: row?.brand_subtitle || 'Ecossistema',
        logoUrl: row?.logo_url || '',
        primaryColor: row?.primary_color || '#1F6FFF',
        customDomain: row?.custom_domain || '',
      },
    });
  } catch (error) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[Partner Branding GET] Erro:', error);
    return NextResponse.json({ error: 'Erro ao carregar identidade visual.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { session, org } = await assertSessionAndOrganization(
      req,
      extractOrgIdFromBody(body)
    );

    const userRes = await query(
      `SELECT role FROM auth.users WHERE id = $1 LIMIT 1;`,
      [session.userId]
    );
    const role = userRes.rows[0]?.role;
    if (role !== 'super_admin' && role !== 'agency_admin') {
      return NextResponse.json(
        { error: 'Apenas parceiros White Label ou administradores podem alterar a marca.' },
        { status: 403 }
      );
    }

    const brandName = String(body.brandName || 'Agillex').trim().slice(0, 80) || 'Agillex';
    const brandSubtitle = String(body.brandSubtitle || 'Ecossistema').trim().slice(0, 80);
    const logoUrl = String(body.logoUrl || '').trim().slice(0, 500);
    const primaryColor = sanitizeColor(body.primaryColor);
    const customDomain = String(body.customDomain || '').trim().slice(0, 120);

    const upsertRes = await query(
      `INSERT INTO public.partner_branding (
         organization_id, brand_name, brand_subtitle, logo_url, primary_color, custom_domain, updated_at
       ) VALUES ($1::uuid, $2, $3, $4, $5, $6, NOW())
       ON CONFLICT (organization_id) DO UPDATE SET
         brand_name = EXCLUDED.brand_name,
         brand_subtitle = EXCLUDED.brand_subtitle,
         logo_url = EXCLUDED.logo_url,
         primary_color = EXCLUDED.primary_color,
         custom_domain = EXCLUDED.custom_domain,
         updated_at = NOW()
       RETURNING brand_name, brand_subtitle, logo_url, primary_color, custom_domain;`,
      [org.organizationId, brandName, brandSubtitle, logoUrl, primaryColor, customDomain]
    );

    const row = upsertRes.rows[0];
    const routeStatus = await syncPartnerTraefikRoute(org.organizationId, row.custom_domain || '');
    return NextResponse.json({
      success: true,
      traefikSynced: routeStatus.synced,
      branding: {
        brandName: row.brand_name,
        brandSubtitle: row.brand_subtitle,
        logoUrl: row.logo_url,
        primaryColor: row.primary_color,
        customDomain: row.custom_domain,
      },
    });
  } catch (error) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[Partner Branding POST] Erro:', error);
    return NextResponse.json({ error: 'Erro ao salvar identidade visual.' }, { status: 500 });
  }
}
