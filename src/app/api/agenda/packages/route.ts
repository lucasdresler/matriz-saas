import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { ensureAgendaTables } from '@/lib/agenda-db';
import { syncPackageToScheduler } from '@/lib/scheduler-sync';
import {
  assertSessionAndOrganization,
  authErrorResponse,
  extractOrgIdFromBody,
  extractOrgIdFromQuery,
} from '@/lib/authz';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { org } = await assertSessionAndOrganization(req, extractOrgIdFromBody(body));
    await ensureAgendaTables();
    const {
      id,
      name,
      description = '',
      price,
      validityDays = 30,
      sessionsCount = 4,
    } = body;

    const orgId = org.organizationId;

    if (typeof name !== 'string' || !name.trim()) {
      return NextResponse.json({ error: 'O nome do pacote é obrigatório' }, { status: 400 });
    }

    const numPrice = parseFloat(String(price)) || 0;
    const numDays = parseInt(String(validityDays), 10) || 30;
    const numSessions = parseInt(String(sessionsCount), 10) || 4;

    if (!Number.isFinite(numPrice) || numPrice < 0 || numDays < 1 || numSessions < 1) {
      return NextResponse.json({ error: 'Preço, validade e sessões devem ser positivos' }, { status: 400 });
    }

    const cleanDesc = typeof description === 'string' ? description.trim() : '';

    let pkgId = id;
    if (typeof id === 'string' && UUID_REGEX.test(id)) {
      const updRes = await query(
        `UPDATE service_packages
         SET name = $1, description = $2, price = $3,
             validity_days = $4, sessions_count = $5
         WHERE id = $6 AND organization_id = $7
         RETURNING id;`,
        [name.trim(), cleanDesc, numPrice, numDays, numSessions, id, orgId]
      );
      if (updRes.rows.length === 0) {
        return NextResponse.json({ error: 'Pacote não encontrado neste workspace' }, { status: 404 });
      }
      pkgId = updRes.rows[0].id;
    } else {
      const insRes = await query(
        `INSERT INTO service_packages (
           organization_id, name, description, price, validity_days, sessions_count, is_active
         ) VALUES ($1, $2, $3, $4, $5, $6, true)
         RETURNING id;`,
        [orgId, name.trim(), cleanDesc, numPrice, numDays, numSessions]
      );
      pkgId = insRes.rows[0]?.id;
    }

    // Sincronizar automaticamente com a agenda pública (alllogic_scheduler)
    try {
      if (org.organizationSlug) {
        await syncPackageToScheduler(org.organizationSlug, {
          name: name.trim(),
          description: cleanDesc,
          price: numPrice,
          sessionsCount: numSessions,
          validityDays: numDays,
          isActive: true,
        });
      }
    } catch (syncErr) {
      console.warn('[Packages API] Falha na sincronização com scheduler:', syncErr);
    }

    return NextResponse.json({ success: true, packageId: pkgId });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[Agenda Packages API] Erro:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro interno' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const { org } = await assertSessionAndOrganization(req, extractOrgIdFromQuery(url));
    await ensureAgendaTables();
    const id = url.searchParams.get('id');
    if (!id || !UUID_REGEX.test(id)) {
      return NextResponse.json({ error: 'ID do pacote inválido ou obrigatório' }, { status: 400 });
    }

    const orgId = org.organizationId;

    const delRes = await query(
      'UPDATE service_packages SET is_active = false WHERE id = $1::uuid AND organization_id = $2 RETURNING id;',
      [id, orgId]
    );
    if (delRes.rows.length === 0) {
      return NextResponse.json({ error: 'Pacote não encontrado neste workspace' }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[Agenda Packages DELETE] Erro:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro interno' },
      { status: 500 }
    );
  }
}
