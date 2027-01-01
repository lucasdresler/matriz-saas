import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { optionalEnv, requireEnv } from '@/lib/env';
import {
  assertSessionAndOrganization,
  authErrorResponse,
  extractOrgIdFromBody,
  extractOrgIdFromQuery,
} from '@/lib/authz';
import {
  buildGoogleCalendarAuthUrl,
  isGoogleOAuthConfigured,
  syncOrganizationGoogleCalendar,
} from '@/lib/google-calendar';

export function signGoogleOAuthState(
  organizationId: string,
  userId: string,
  organizationSlug?: string
): string {
  const payload = Buffer.from(
    JSON.stringify({
      organizationId,
      userId,
      organizationSlug: organizationSlug || undefined,
      ts: Date.now(),
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', requireEnv('AUTH_SECRET'))
    .update(`gcal:${payload}`)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyGoogleOAuthState(
  state: string
): { organizationId: string; userId: string; organizationSlug?: string } | null {
  try {
    const [payload, sig] = state.split('.');
    if (!payload || !sig) return null;
    const expected = crypto
      .createHmac('sha256', requireEnv('AUTH_SECRET'))
      .update(`gcal:${payload}`)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed?.organizationId || !parsed?.userId) return null;
    if (Date.now() - Number(parsed.ts || 0) > 15 * 60_000) return null;
    const rawSlug = typeof parsed.organizationSlug === 'string' ? parsed.organizationSlug.trim() : '';
    const safeSlug = /^[a-z0-9-]+$/i.test(rawSlug) ? rawSlug : undefined;
    return {
      organizationId: String(parsed.organizationId),
      userId: String(parsed.userId),
      organizationSlug: safeSlug,
    };
  } catch {
    return null;
  }
}

async function ensureFeedToken(organizationId: string): Promise<string> {
  const existing = await query(
    `SELECT calendar_feed_token FROM public.organizations WHERE id = $1::uuid LIMIT 1;`,
    [organizationId]
  );
  const current = existing.rows[0]?.calendar_feed_token;
  if (current) return String(current);

  const token = crypto.randomBytes(24).toString('base64url');
  await query(
    `UPDATE public.organizations SET calendar_feed_token = $1 WHERE id = $2::uuid;`,
    [token, organizationId]
  );
  return token;
}

export async function GET(req: NextRequest) {
  try {
    const { org } = await assertSessionAndOrganization(req, extractOrgIdFromQuery(req.nextUrl));
    const feedToken = await ensureFeedToken(org.organizationId);
    const appBase = (optionalEnv('APP_URL_BASE') || 'https://hub.agillex.com.br').replace(/\/+$/, '');

    const res = await query(
      `SELECT google_calendar_email, google_calendar_refresh_token_enc IS NOT NULL AS connected
       FROM public.organizations WHERE id = $1::uuid LIMIT 1;`,
      [org.organizationId]
    );

    return NextResponse.json({
      success: true,
      oauthConfigured: isGoogleOAuthConfigured(),
      connected: Boolean(res.rows[0]?.connected),
      googleEmail: res.rows[0]?.google_calendar_email || null,
      feedUrl: `${appBase}/api/agenda/calendar-feed/${feedToken}`,
    });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') return authErrorResponse(error);
    console.error('[Agenda Google GET]', error);
    return NextResponse.json({ error: 'Erro ao consultar integração de calendário.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { session, org } = await assertSessionAndOrganization(req, extractOrgIdFromBody(body));
    const action = typeof body?.action === 'string' ? body.action : 'get_auth_url';

    if (action === 'disconnect') {
      await query(
        `UPDATE public.organizations
         SET google_calendar_refresh_token_enc = NULL,
             google_calendar_email = NULL,
             updated_at = NOW()
         WHERE id = $1::uuid;`,
        [org.organizationId]
      );
      return NextResponse.json({ success: true, connected: false });
    }

    if (!isGoogleOAuthConfigured()) {
      return NextResponse.json(
        {
          error:
            'Credenciais OAuth Google (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) ainda não configuradas no ambiente. Use o link de assinatura .ics (WebCal) ao lado.',
          oauthConfigured: false,
        },
        { status: 503 }
      );
    }

    if (action === 'sync_now') {
      const summary = await syncOrganizationGoogleCalendar(org.organizationId);
      return NextResponse.json({ success: true, ...summary });
    }

    const state = signGoogleOAuthState(org.organizationId, session.userId, org.organizationSlug);
    const authUrl = buildGoogleCalendarAuthUrl(state);
    return NextResponse.json({ success: true, authUrl });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') return authErrorResponse(error);
    console.error('[Agenda Google POST]', error);
    return NextResponse.json({ error: 'Erro ao iniciar conexão Google Calendar.' }, { status: 500 });
  }
}
