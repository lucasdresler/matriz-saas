import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { initialServices } from '@/lib/mockData';
import { syncServiceToScheduler, deleteServiceFromScheduler } from '@/lib/scheduler-sync';
import {
  assertSessionAndOrganization,
  authErrorResponse,
  extractOrgIdFromBody,
  extractOrgIdFromQuery,
} from '@/lib/authz';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest) {
  try {
    const rawOrgId = extractOrgIdFromQuery(new URL(req.url));
    const { org } = await assertSessionAndOrganization(req, rawOrgId);
    const orgId = org.organizationId;

    // Se for o workspace administrativo AllLogic, garantir serviços padrão do catálogo oficial
    if (org.organizationSlug === 'alllogic' || orgId === 'a0000000-0000-0000-0000-000000000001') {
      for (const srv of initialServices) {
        await query(
          `INSERT INTO services (
             organization_id, name, price, duration_minutes, description, is_active, created_at
           )
           SELECT $1::uuid, $2::varchar, $3::numeric, $4::int, $5::text, true, NOW()
           WHERE NOT EXISTS (
             SELECT 1 FROM services WHERE organization_id = $1::uuid AND name = $2::varchar AND is_active = true
           );`,
          [orgId, srv.name, srv.price, srv.durationMinutes, srv.description]
        );
      }
    }

    const servicesRes = await query(
      `SELECT 
         id,
         organization_id as "orgId",
         name,
         price::float as price,
         COALESCE(duration_minutes, 30) as "durationMinutes",
         COALESCE(description, '') as description,
         is_active as "isActive"
       FROM services
       WHERE organization_id = $1 AND is_active = true
       ORDER BY created_at ASC;`,
      [orgId]
    );

    return NextResponse.json({
      success: true,
      services: servicesRes.rows.map((s: any) => ({
        ...s,
        orgId: s.orgId || orgId,
      })),
    });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[Services API] Erro ao buscar serviços:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro interno' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { id, name, price, durationMinutes = 30, description = '' } = body;

    const { org } = await assertSessionAndOrganization(req, extractOrgIdFromBody(body));
    const orgId = org.organizationId;

    if (typeof name !== 'string' || name.trim() === '') {
      return NextResponse.json({ error: 'O nome do serviço é obrigatório' }, { status: 400 });
    }

    const numPrice =
      typeof price === 'number'
        ? price
        : parseFloat(String(price ?? '').replace(/[^\d.,-]/g, '').replace(',', '.')) || 0;
    const numDuration = parseInt(String(durationMinutes), 10) || 30;

    if (!Number.isFinite(numPrice) || numPrice < 0) {
      return NextResponse.json({ error: 'O preço do serviço não pode ser negativo' }, { status: 400 });
    }
    if (!Number.isFinite(numDuration) || numDuration < 1 || numDuration > 1440) {
      return NextResponse.json({ error: 'A duração do serviço deve estar entre 1 e 1440 minutos' }, { status: 400 });
    }

    const cleanDesc = typeof description === 'string' ? description.trim() : '';

    let res;
    if (typeof id === 'string' && UUID_REGEX.test(id)) {
      // Atualizar serviço existente restrito à organização autorizada
      res = await query(
        `UPDATE services
         SET name = $1,
             price = $2,
             duration_minutes = $3,
             description = $4
         WHERE id = $5 AND organization_id = $6
         RETURNING id;`,
        [name.trim(), numPrice, numDuration, cleanDesc, id, orgId]
      );
      if (res.rows.length === 0) {
        return NextResponse.json({ error: 'Serviço não encontrado neste workspace' }, { status: 404 });
      }
    } else {
      // Criar novo serviço vinculado à organização ativa
      res = await query(
        `INSERT INTO services (
           organization_id, name, price, duration_minutes, description, is_active, created_at
         ) VALUES ($1, $2, $3, $4, $5, true, NOW())
         RETURNING id;`,
        [orgId, name.trim(), numPrice, numDuration, cleanDesc]
      );
    }

    // Sincronizar automaticamente com a página pública da Agenda (alllogic_scheduler)
    try {
      if (org.organizationSlug) {
        await syncServiceToScheduler(org.organizationSlug, {
          name: name.trim(),
          price: numPrice,
          durationMinutes: numDuration,
          description: cleanDesc,
          isActive: true,
        });
      }
    } catch (syncErr) {
      console.warn('[Services API] Falha na sincronização com scheduler:', syncErr);
    }

    return NextResponse.json({
      success: true,
      serviceId: res.rows[0]?.id,
    });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[Services API] Erro ao salvar serviço:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro interno' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const id = url.searchParams.get('id');
    const { org } = await assertSessionAndOrganization(req, extractOrgIdFromQuery(url));
    const orgId = org.organizationId;

    if (!id || !UUID_REGEX.test(id)) {
      return NextResponse.json({ error: 'ID do serviço inválido ou obrigatório' }, { status: 400 });
    }

    const updated = await query(
      `UPDATE services
       SET is_active = false
       WHERE id = $1::uuid AND organization_id = $2::uuid
       RETURNING name;`,
      [id, orgId]
    );

    if (updated.rows.length === 0) {
      return NextResponse.json({ error: 'Serviço não encontrado neste workspace' }, { status: 404 });
    }

    // Sincronizar desativação na Agenda pública apenas após confirmar posse na organização
    try {
      if (org.organizationSlug && updated.rows[0]?.name) {
        await deleteServiceFromScheduler(org.organizationSlug, updated.rows[0].name);
      }
    } catch {
      // Falha de sincronização não reverte a desativação local
    }

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[Services API] Erro ao desativar serviço:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro interno' },
      { status: 500 }
    );
  }
}
