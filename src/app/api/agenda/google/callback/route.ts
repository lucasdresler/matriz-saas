import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { verifyGoogleOAuthState } from '@/app/api/agenda/google/route';
import { exchangeGoogleAuthCode, syncOrganizationGoogleCalendar } from '@/lib/google-calendar';
import { encryptTenantSecret } from '@/lib/secret-box';
import { optionalEnv } from '@/lib/env';

export async function GET(req: NextRequest) {
  const appBase = (optionalEnv('APP_URL_BASE') || 'https://hub.agillex.com.br').replace(/\/+$/, '');
  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');

  if (!code || !state) {
    return NextResponse.redirect(`${appBase}/?tab=agenda&google=error`);
  }

  const parsed = verifyGoogleOAuthState(state);
  if (!parsed) {
    return NextResponse.redirect(`${appBase}/?tab=agenda&google=invalid_state`);
  }

  const targetBase = parsed.organizationSlug ? `${appBase}/${parsed.organizationSlug}` : `${appBase}/`;

  try {
    const tokens = await exchangeGoogleAuthCode(code);
    if (tokens.refreshToken) {
      const encrypted = encryptTenantSecret(tokens.refreshToken);
      await query(
        `UPDATE public.organizations
         SET google_calendar_refresh_token_enc = $1,
             google_calendar_email = $2,
             google_calendar_id = COALESCE(google_calendar_id, 'primary'),
             updated_at = NOW()
         WHERE id = $3::uuid;`,
        [encrypted, tokens.email || null, parsed.organizationId]
      );
      await syncOrganizationGoogleCalendar(parsed.organizationId).catch((syncErr) => {
        console.warn('[Agenda Google Callback] Aviso na sincronização inicial:', syncErr);
      });
    } else if (tokens.email) {
      await query(
        `UPDATE public.organizations SET google_calendar_email = $1, updated_at = NOW() WHERE id = $2::uuid;`,
        [tokens.email, parsed.organizationId]
      );
    }

    return NextResponse.redirect(`${targetBase}?tab=agenda&google=connected`);
  } catch (err) {
    console.error('[Agenda Google Callback]', err);
    return NextResponse.redirect(`${targetBase}?tab=agenda&google=error`);
  }
}
