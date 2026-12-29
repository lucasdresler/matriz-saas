import { NextRequest, NextResponse } from 'next/server';
import { query, withTransaction } from '@/lib/db';
import { ensureAgendaTables } from '@/lib/agenda-db';
import { syncProfessionalToScheduler } from '@/lib/scheduler-sync';
import { getOrganizationEntitlements } from '@/lib/plan-entitlements';
import {
  AuthError,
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
      specialty = 'Especialista',
      phone = '',
      email = '',
      serviceCommissionPct = 0,
      productCommissionPct = 0,
      availability = [],
      serviceIds = [],
    } = body;

    const orgId = org.organizationId;

    if (typeof name !== 'string' || !name.trim()) {
      return NextResponse.json({ error: 'O nome do profissional é obrigatório' }, { status: 400 });
    }

    const sCommission = parseFloat(String(serviceCommissionPct)) || 0;
    const pCommission = parseFloat(String(productCommissionPct)) || 0;
    if (
      !Number.isFinite(sCommission) || sCommission < 0 || sCommission > 100 ||
      !Number.isFinite(pCommission) || pCommission < 0 || pCommission > 100
    ) {
      return NextResponse.json({ error: 'Percentuais de comissão devem estar entre 0 e 100' }, { status: 400 });
    }

    const cleanName = name.trim();
    const cleanSpecialty = typeof specialty === 'string' && specialty.trim() ? specialty.trim() : 'Especialista';
    const cleanPhone = typeof phone === 'string' ? phone.trim() : '';
    const cleanEmail = typeof email === 'string' ? email.trim() : '';

    const validServiceIds = Array.isArray(serviceIds)
      ? Array.from(new Set(serviceIds.filter((s): s is string => typeof s === 'string' && UUID_REGEX.test(s))))
      : [];

    const txResult = await withTransaction(async (client) => {
      let profId: string;

      if (typeof id === 'string' && UUID_REGEX.test(id)) {
        const updRes = await client.query(
          `UPDATE professionals
           SET name = $1, specialty = $2, phone = $3, email = $4,
               service_commission_pct = $5, product_commission_pct = $6
           WHERE id = $7 AND organization_id = $8
           RETURNING id;`,
          [cleanName, cleanSpecialty, cleanPhone, cleanEmail, sCommission, pCommission, id, orgId]
        );
        if (updRes.rows.length === 0) {
          return { notFound: true as const };
        }
        profId = updRes.rows[0].id;
      } else {
        const entitlements = await getOrganizationEntitlements(orgId);
        if (entitlements && entitlements.isTrialExpired) {
          return { quotaError: 'Período de testes expirado. Assine um plano para cadastrar profissionais.', statusCode: 403 as const };
        }
        const limit = entitlements?.quotas.professionalsLimit ?? 1;
        if (!entitlements?.isMaster) {
          const countRes = await client.query(
            `SELECT COUNT(*)::int AS total
             FROM professionals
             WHERE organization_id = $1 AND COALESCE(is_active, true) = true;`,
            [orgId]
          );
          const totalActive = Number(countRes.rows[0]?.total ?? 0);
          if (totalActive >= limit) {
            return {
              quotaError: `Limite do plano atingido: máximo de ${limit} profissional(is) ativo(s). Faça upgrade para adicionar mais.`,
              statusCode: 403 as const,
            };
          }
        }
        const insRes = await client.query(
          `INSERT INTO professionals (
             organization_id, name, specialty, phone, email,
             service_commission_pct, product_commission_pct, is_active
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, true)
           RETURNING id;`,
          [orgId, cleanName, cleanSpecialty, cleanPhone, cleanEmail, sCommission, pCommission]
        );
        profId = insRes.rows[0].id;
      }

      if (Array.isArray(availability) && availability.length > 0) {
        for (const item of availability) {
          const day = parseInt(String(item?.day_of_week), 10);
          if (!Number.isFinite(day) || day < 0 || day > 6) continue;
          const start = typeof item.start_time === 'string' && item.start_time ? item.start_time : '09:00';
          const end = typeof item.end_time === 'string' && item.end_time ? item.end_time : '19:00';
          const breakStart = typeof item.break_start === 'string' && item.break_start ? item.break_start : '12:00';
          const breakEnd = typeof item.break_end === 'string' && item.break_end ? item.break_end : '13:00';
          const isActive = item.is_active !== false;

          await client.query(
            `INSERT INTO professional_availability (
               professional_id, day_of_week, start_time, end_time, break_start, break_end, is_active
             ) VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (professional_id, day_of_week)
             DO UPDATE SET start_time = EXCLUDED.start_time,
                           end_time = EXCLUDED.end_time,
                           break_start = EXCLUDED.break_start,
                           break_end = EXCLUDED.break_end,
                           is_active = EXCLUDED.is_active;`,
            [profId, day, start, end, breakStart, breakEnd, isActive]
          );
        }
      }

      // Atualizar vínculos apenas para serviços que pertencem à mesma organização
      let serviceNames: string[] | undefined = undefined;
      if (Array.isArray(serviceIds)) {
        await client.query('DELETE FROM professional_services WHERE professional_id = $1::uuid;', [profId]);
        if (validServiceIds.length > 0) {
          const ownedServicesRes = await client.query(
            'SELECT id, name FROM services WHERE id = ANY($1::uuid[]) AND organization_id = $2;',
            [validServiceIds, orgId]
          );
          if (ownedServicesRes.rows.length !== validServiceIds.length) {
            throw new AuthError('Um ou mais serviços informados não pertencem a este workspace', 403);
          }
          for (const srv of ownedServicesRes.rows) {
            await client.query(
              `INSERT INTO professional_services (professional_id, service_id)
               VALUES ($1::uuid, $2::uuid)
               ON CONFLICT DO NOTHING;`,
              [profId, srv.id]
            );
          }
          serviceNames = ownedServicesRes.rows.map((r: { name: string }) => r.name);
        } else {
          serviceNames = [];
        }
      }

      return { notFound: false as const, profId, serviceNames };
    });

    if ('quotaError' in txResult && txResult.quotaError) {
      return NextResponse.json({ error: txResult.quotaError }, { status: txResult.statusCode || 403 });
    }
    if ('notFound' in txResult && txResult.notFound) {
      return NextResponse.json({ error: 'Profissional não encontrado neste workspace' }, { status: 404 });
    }

    // Sincronizar automaticamente com a agenda pública (alllogic_scheduler)
    try {
      if (org.organizationSlug) {
        await syncProfessionalToScheduler(org.organizationSlug, {
          name: cleanName,
          specialty: cleanSpecialty,
          phone: cleanPhone,
          email: cleanEmail,
          isActive: true,
          serviceNames: txResult.serviceNames,
        });
      }
    } catch (syncErr) {
      console.warn('[Professionals API] Falha na sincronização com scheduler:', syncErr);
    }

    return NextResponse.json({ success: true, professionalId: txResult.profId });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[Agenda Professionals API] Erro:', error);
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
      return NextResponse.json({ error: 'ID do profissional inválido ou obrigatório' }, { status: 400 });
    }

    const orgId = org.organizationId;

    const delRes = await query(
      'UPDATE professionals SET is_active = false WHERE id = $1::uuid AND organization_id = $2 RETURNING id;',
      [id, orgId]
    );
    if (delRes.rows.length === 0) {
      return NextResponse.json({ error: 'Profissional não encontrado neste workspace' }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[Agenda Professionals DELETE] Erro:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro interno' },
      { status: 500 }
    );
  }
}
