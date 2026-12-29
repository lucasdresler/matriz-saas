import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import {
  assertSessionAndOrganization,
  authErrorResponse,
  extractOrgIdFromBody,
  extractOrgIdFromQuery,
} from '@/lib/authz';
import {
  connectOrCreateEvolutionInstance,
  getEvolutionConnectionStatus,
  logoutEvolutionInstance,
} from '@/lib/evolution';

export async function GET(req: NextRequest) {
  try {
    const { org } = await assertSessionAndOrganization(req, extractOrgIdFromQuery(req.nextUrl));
    const status = await getEvolutionConnectionStatus(org.organizationId, org.organizationSlug);

    const dbStatus =
      status.state === 'open'
        ? 'connected'
        : status.state === 'connecting'
          ? 'qr_ready'
          : 'disconnected';

    await query(
      `UPDATE public.organizations SET whatsapp_status = $1, updated_at = NOW() WHERE id = $2::uuid;`,
      [dbStatus, org.organizationId]
    ).catch(() => {});

    return NextResponse.json({ success: true, ...status });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[WhatsApp Instance GET]', error);
    return NextResponse.json({ error: 'Erro ao consultar status do WhatsApp.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { org } = await assertSessionAndOrganization(req, extractOrgIdFromBody(body));
    const action = typeof body?.action === 'string' ? body.action : 'connect';

    if (action === 'disconnect' || action === 'logout') {
      const ok = await logoutEvolutionInstance(org.organizationId);
      await query(
        `UPDATE public.organizations SET whatsapp_status = 'disconnected', updated_at = NOW() WHERE id = $1::uuid;`,
        [org.organizationId]
      );
      return NextResponse.json({
        success: true,
        disconnected: ok,
        state: 'close',
      });
    }

    const result = await connectOrCreateEvolutionInstance(org.organizationId, org.organizationSlug);
    const dbStatus =
      result.state === 'open'
        ? 'connected'
        : result.state === 'connecting'
          ? 'qr_ready'
          : 'disconnected';

    await query(
      `UPDATE public.organizations SET whatsapp_status = $1, updated_at = NOW() WHERE id = $2::uuid;`,
      [dbStatus, org.organizationId]
    ).catch(() => {});

    return NextResponse.json({
      success: result.configured && !result.lastError,
      ...result,
    });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[WhatsApp Instance POST]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro ao conectar WhatsApp.' },
      { status: 500 }
    );
  }
}
