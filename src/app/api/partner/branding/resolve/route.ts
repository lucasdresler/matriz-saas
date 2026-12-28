import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';

export async function GET(req: NextRequest) {
  try {
    const rawHost = req.headers.get('x-forwarded-host') || req.headers.get('host') || '';
    const host = rawHost.split(':')[0].trim().toLowerCase();

    if (
      !host ||
      host === 'localhost' ||
      host === 'hub.agillex.com.br' ||
      host === 'hub.alllogiconline.com.br'
    ) {
      return NextResponse.json({ found: false, branding: null });
    }

    const res = await query(
      `SELECT brand_name, brand_subtitle, logo_url, primary_color
       FROM public.partner_branding
       WHERE LOWER(custom_domain) = $1
       LIMIT 1;`,
      [host]
    );

    const row = res.rows[0];
    if (!row) {
      return NextResponse.json({ found: false, branding: null });
    }

    return NextResponse.json({
      found: true,
      branding: {
        brandName: row.brand_name || 'Plataforma',
        brandSubtitle: row.brand_subtitle || 'Painel Operacional',
        logoUrl: row.logo_url || '',
        primaryColor: row.primary_color || '#1F6FFF',
      },
    });
  } catch {
    return NextResponse.json({ found: false, branding: null });
  }
}
