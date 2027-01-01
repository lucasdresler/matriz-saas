import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { ensureAgendaTables } from '@/lib/agenda-db';
import { getSchedulerPool } from '@/lib/scheduler-sync';
import { decryptTenantSecret } from '@/lib/secret-box';
import {
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  ensureSchedulerGoogleLinksTable,
  isGoogleOAuthConfigured,
  updateGoogleCalendarEvent,
} from '@/lib/google-calendar';
import { Appointment } from '@/types';
import {
  assertSessionAndOrganization,
  authErrorResponse,
  extractOrgIdFromBody,
  extractOrgIdFromQuery,
} from '@/lib/authz';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_STATUSES = new Set(['confirmed', 'pending', 'canceled', 'completed']);

function isValidCalendarDate(dateStr: string): boolean {
  if (!DATE_REGEX.test(dateStr)) return false;
  const parsed = new Date(`${dateStr}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === dateStr;
}

export async function GET(req: NextRequest) {
  try {
    const { org } = await assertSessionAndOrganization(
      req,
      extractOrgIdFromQuery(new URL(req.url))
    );
    await ensureAgendaTables();
    const orgId = org.organizationId;
    const orgSlug = org.organizationSlug;

    const appointments: Appointment[] = [];

    // 1. Consultar motor da Agenda (alllogic_scheduler)
    try {
      const schedulerPool = getSchedulerPool();
      const estabRes = await schedulerPool.query(
        'SELECT id FROM estabelecimento WHERE slug = $1 LIMIT 1;',
        [orgSlug]
      );
      const estabId = estabRes.rows[0]?.id;

      if (estabId) {
        const syncedSchedIds = new Set<number>();
        try {
          await ensureSchedulerGoogleLinksTable();
          const linksRes = await query(
            `SELECT scheduler_agendamento_id
             FROM public.scheduler_google_links
             WHERE organization_id = $1::uuid
               AND last_status NOT IN ('cancelado', 'canceled');`,
            [orgId]
          );
          for (const lr of linksRes.rows) {
            syncedSchedIds.add(Number(lr.scheduler_agendamento_id));
          }
        } catch {
          // Opcional se tabela ainda não existir
        }

        const agRes = await schedulerPool.query(
          `SELECT 
             a.id,
             a.cliente_nome,
             a.cliente_telefone,
             a.data,
             a.hora,
             a.status,
             a.token_acesso,
             COALESCE(a.profissional_nome_snapshot, p.nome, 'Especialista') AS profissional_nome,
             COALESCE(string_agg(COALESCE(ags.nome_servico, s.nome), ', '), 'Atendimento') AS servicos_nomes,
             COALESCE(sum(COALESCE(ags.duracao_minutos, s.duracao_minutos, 30)), 30)::int AS duracao_minutos
           FROM agendamento a
           LEFT JOIN profissional p ON p.id = a.profissional_id
           LEFT JOIN agendamento_servico ags ON ags.agendamento_id = a.id
           LEFT JOIN servico s ON s.id = ags.servico_id
           WHERE a.estabelecimento_id = $1
           GROUP BY a.id, a.cliente_nome, a.cliente_telefone, a.data, a.hora, a.status, a.token_acesso, a.profissional_nome_snapshot, p.nome
           ORDER BY a.data DESC, a.hora DESC;`,
          [estabId]
        );

        for (const r of agRes.rows) {
          let mappedStatus: 'confirmed' | 'pending' | 'canceled' = 'confirmed';
          const rawStatus = (r.status || '').toLowerCase();
          if (rawStatus === 'cancelado') mappedStatus = 'canceled';
          else if (rawStatus === 'pendente') mappedStatus = 'pending';
          else mappedStatus = 'confirmed';

          appointments.push({
            id: String(r.id),
            orgId: orgId,
            leadId: String(r.id),
            leadName: r.cliente_nome || 'Cliente',
            serviceName: r.servicos_nomes || 'Atendimento',
            date: r.data || '',
            time: r.hora ? r.hora.substring(0, 5) : '09:00',
            durationMinutes: r.duracao_minutos || 30,
            status: mappedStatus,
            googleSynced: syncedSchedIds.has(Number(r.id)) && mappedStatus !== 'canceled',
            location: r.profissional_nome || 'Especialista',
          });
        }
      }
    } catch (schedErr: any) {
      console.warn('[Agenda Appointments API] Falha ao consultar scheduler:', schedErr?.message || schedErr);
    }

    // 2. Consultar agendamentos locais (matriz_db.appointments)
    try {
      const localRes = await query(
        `SELECT 
           a.id,
           a.organization_id,
           a.lead_id,
           COALESCE(l.name, 'Cliente') as lead_name,
           a.service_name,
           a.appointment_date::text as date,
           to_char(a.appointment_time, 'HH24:MI') as time,
           COALESCE(a.duration_minutes, 30) as duration_minutes,
           a.status,
           COALESCE(a.google_synced, false) as google_synced,
           a.location
         FROM appointments a
         LEFT JOIN leads l ON l.id = a.lead_id
         WHERE a.organization_id = $1
         ORDER BY a.appointment_date DESC, a.appointment_time DESC;`,
        [orgId]
      );

      for (const r of localRes.rows) {
        let mappedStatus: 'confirmed' | 'pending' | 'canceled' = 'confirmed';
        const rawStatus = (r.status || '').toLowerCase();
        if (rawStatus === 'canceled' || rawStatus === 'cancelado') mappedStatus = 'canceled';
        else if (rawStatus === 'pending' || rawStatus === 'pendente') mappedStatus = 'pending';
        else mappedStatus = 'confirmed';

        appointments.push({
          id: r.id,
          orgId: orgId,
          leadId: r.lead_id || r.id,
          leadName: r.lead_name || 'Cliente',
          serviceName: r.service_name || 'Atendimento',
          date: r.date || '',
          time: r.time || '09:00',
          durationMinutes: r.duration_minutes || 30,
          status: mappedStatus,
          googleSynced: !!r.google_synced,
          location: r.location || 'Consultório Principal',
        });
      }
    } catch (locErr: any) {
      console.warn('[Agenda Appointments API] Falha ao consultar matriz_db.appointments:', locErr?.message || locErr);
    }

    return NextResponse.json({
      success: true,
      appointments,
    });
  } catch (error: any) {
    if (error.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[Agenda Appointments API] Erro no GET:', error);
    return NextResponse.json({ error: error.message || 'Erro interno' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { org } = await assertSessionAndOrganization(req, extractOrgIdFromBody(body));
    await ensureAgendaTables();
    const { action = 'update_status', appointmentId, status, date, time } = body;

    if (!appointmentId) {
      return NextResponse.json({ error: 'ID do agendamento obrigatório' }, { status: 400 });
    }

    const orgId = org.organizationId;
    const orgSlug = org.organizationSlug;
    const rawId = String(appointmentId).trim();
    const isSchedulerId = /^\d+$/.test(rawId);
    const isUuidId = UUID_REGEX.test(rawId);
    if (!isSchedulerId && !isUuidId) {
      return NextResponse.json({ error: 'ID do agendamento em formato inválido' }, { status: 400 });
    }

    if (action === 'reschedule') {
      if (
        typeof date !== 'string' ||
        typeof time !== 'string' ||
        !isValidCalendarDate(date.trim()) ||
        !TIME_REGEX.test(time.trim())
      ) {
        return NextResponse.json({ error: 'Nova data (YYYY-MM-DD) e horário (HH:MM) válidos são obrigatórios' }, { status: 400 });
      }

      const cleanDate = date.trim();
      const cleanTime = time.trim();

      if (isSchedulerId) {
        const schedId = parseInt(rawId, 10);
        const pool = getSchedulerPool();
        const estabRes = await pool.query('SELECT id, nome FROM estabelecimento WHERE slug = $1 LIMIT 1;', [orgSlug]);
        const estId = estabRes.rows[0]?.id;
        if (!estId) {
          return NextResponse.json({ error: 'Estabelecimento não encontrado para esta organização' }, { status: 404 });
        }
        const upd = await pool.query(
          `UPDATE agendamento
           SET data = $1, hora = $2, status = 'agendado'
           WHERE id = $3 AND estabelecimento_id = $4
           RETURNING id, cliente_nome;`,
          [cleanDate, cleanTime, schedId, estId]
        );
        if (upd.rows.length === 0) {
          return NextResponse.json({ error: 'Agendamento não encontrado neste estabelecimento' }, { status: 404 });
        }

        if (isGoogleOAuthConfigured()) {
          try {
            const orgTok = await query(
              `SELECT google_calendar_refresh_token_enc, COALESCE(google_calendar_id, 'primary') AS calendar_id
               FROM public.organizations WHERE id = $1::uuid AND google_calendar_refresh_token_enc IS NOT NULL LIMIT 1;`,
              [orgId]
            );
            const enc = orgTok.rows[0]?.google_calendar_refresh_token_enc;
            if (enc) {
              await ensureSchedulerGoogleLinksTable();
              const linkRes = await query(
                `SELECT google_event_id FROM public.scheduler_google_links
                 WHERE organization_id = $1::uuid AND scheduler_agendamento_id = $2 LIMIT 1;`,
                [orgId, schedId]
              );
              const existingGoogleId = linkRes.rows[0]?.google_event_id;
              const refreshToken = decryptTenantSecret(String(enc));
              const calendarId = String(orgTok.rows[0]?.calendar_id || 'primary');
              if (existingGoogleId) {
                await updateGoogleCalendarEvent({
                  refreshToken,
                  eventId: String(existingGoogleId),
                  calendarId,
                  date: cleanDate,
                  time: cleanTime,
                  durationMinutes: 45,
                });
                await query(
                  `UPDATE public.scheduler_google_links
                   SET last_date = $1, last_time = $2, last_status = 'agendado', updated_at = timezone('utc', now())
                   WHERE organization_id = $3::uuid AND scheduler_agendamento_id = $4;`,
                  [cleanDate, cleanTime.slice(0, 5), orgId, schedId]
                );
              } else {
                const created = await createGoogleCalendarEvent({
                  refreshToken,
                  calendarId,
                  summary: `Atendimento — ${upd.rows[0]?.cliente_nome || 'Cliente'}`,
                  description: `Vitrine Agillex Agenda (${String(estabRes.rows[0]?.nome || orgSlug)})`,
                  date: cleanDate,
                  time: cleanTime,
                  durationMinutes: 45,
                });
                if (created?.eventId) {
                  await query(
                    `INSERT INTO public.scheduler_google_links (
                       organization_id, scheduler_agendamento_id, google_event_id,
                       last_date, last_time, last_status, updated_at
                     ) VALUES ($1::uuid, $2, $3, $4, $5, 'agendado', timezone('utc', now()))
                     ON CONFLICT (organization_id, scheduler_agendamento_id) DO UPDATE
                     SET google_event_id = EXCLUDED.google_event_id,
                         last_date = EXCLUDED.last_date,
                         last_time = EXCLUDED.last_time,
                         last_status = EXCLUDED.last_status,
                         updated_at = timezone('utc', now());`,
                    [orgId, schedId, created.eventId, cleanDate, cleanTime.slice(0, 5)]
                  );
                }
              }
            }
          } catch (gErr) {
            console.warn('[Agenda Appointments] Falha ao reagendar evento da vitrine no Google Calendar:', gErr);
          }
        }
      } else {
        const noteSuffix = ` [Reagendado para ${cleanDate} ${cleanTime}]`;
        const upd = await query(
          `UPDATE appointments
           SET appointment_date = $1::date,
               appointment_time = $2::time,
               status = 'confirmed',
               notes = COALESCE(notes, '') || $5
           WHERE id = $3::uuid AND organization_id = $4
           RETURNING id, google_event_id, duration_minutes, service_name;`,
          [cleanDate, cleanTime, rawId, orgId, noteSuffix]
        );
        if (upd.rows.length === 0) {
          return NextResponse.json({ error: 'Agendamento não encontrado neste workspace' }, { status: 404 });
        }

        const googleEventId = upd.rows[0]?.google_event_id;
        if (googleEventId && isGoogleOAuthConfigured()) {
          try {
            const orgTok = await query(
              `SELECT google_calendar_refresh_token_enc, COALESCE(google_calendar_id, 'primary') AS calendar_id
               FROM public.organizations WHERE id = $1::uuid AND google_calendar_refresh_token_enc IS NOT NULL LIMIT 1;`,
              [orgId]
            );
            const enc = orgTok.rows[0]?.google_calendar_refresh_token_enc;
            if (enc) {
              await updateGoogleCalendarEvent({
                refreshToken: decryptTenantSecret(String(enc)),
                eventId: String(googleEventId),
                calendarId: String(orgTok.rows[0]?.calendar_id || 'primary'),
                date: cleanDate,
                time: cleanTime,
                durationMinutes: Number(upd.rows[0]?.duration_minutes || 45),
              });
            }
          } catch (gErr) {
            console.warn('[Agenda Appointments] Falha ao reagendar no Google Calendar:', gErr);
          }
        }
      }

      return NextResponse.json({ success: true });
    }

    const safeStatus = typeof status === 'string' && ALLOWED_STATUSES.has(status) ? status : 'confirmed';

    // Atualizar status (confirmed, completed, canceled, pending)
    if (isSchedulerId) {
      const schedId = parseInt(rawId, 10);
      let schedulerStatus = 'agendado';
      if (safeStatus === 'canceled') schedulerStatus = 'cancelado';
      else if (safeStatus === 'completed') schedulerStatus = 'concluido';
      else if (safeStatus === 'confirmed') schedulerStatus = 'confirmado';

      const pool = getSchedulerPool();
      const estabRes = await pool.query('SELECT id FROM estabelecimento WHERE slug = $1 LIMIT 1;', [orgSlug]);
      const estId = estabRes.rows[0]?.id;
      if (!estId) {
        return NextResponse.json({ error: 'Estabelecimento não encontrado para esta organização' }, { status: 404 });
      }
      const upd = await pool.query(
        `UPDATE agendamento
         SET status = $1
         WHERE id = $2 AND estabelecimento_id = $3
         RETURNING id;`,
        [schedulerStatus, schedId, estId]
      );
      if (upd.rows.length === 0) {
        return NextResponse.json({ error: 'Agendamento não encontrado neste estabelecimento' }, { status: 404 });
      }

      if (safeStatus === 'canceled' && isGoogleOAuthConfigured()) {
        try {
          const orgTok = await query(
            `SELECT google_calendar_refresh_token_enc, COALESCE(google_calendar_id, 'primary') AS calendar_id
             FROM public.organizations WHERE id = $1::uuid AND google_calendar_refresh_token_enc IS NOT NULL LIMIT 1;`,
            [orgId]
          );
          const enc = orgTok.rows[0]?.google_calendar_refresh_token_enc;
          if (enc) {
            await ensureSchedulerGoogleLinksTable();
            const linkRes = await query(
              `SELECT google_event_id FROM public.scheduler_google_links
               WHERE organization_id = $1::uuid AND scheduler_agendamento_id = $2 LIMIT 1;`,
              [orgId, schedId]
            );
            const googleEventId = linkRes.rows[0]?.google_event_id;
            if (googleEventId) {
              await deleteGoogleCalendarEvent({
                refreshToken: decryptTenantSecret(String(enc)),
                eventId: String(googleEventId),
                calendarId: String(orgTok.rows[0]?.calendar_id || 'primary'),
              });
              await query(
                `UPDATE public.scheduler_google_links
                 SET last_status = 'cancelado', updated_at = timezone('utc', now())
                 WHERE organization_id = $1::uuid AND scheduler_agendamento_id = $2;`,
                [orgId, schedId]
              );
            }
          }
        } catch (gErr) {
          console.warn('[Agenda Appointments] Falha ao remover evento da vitrine no Google Calendar:', gErr);
        }
      }
    } else {
      const upd = await query(
        `UPDATE appointments
         SET status = $1
         WHERE id = $2::uuid AND organization_id = $3
         RETURNING id, google_event_id;`,
        [safeStatus, rawId, orgId]
      );
      if (upd.rows.length === 0) {
        return NextResponse.json({ error: 'Agendamento não encontrado neste workspace' }, { status: 404 });
      }

      const googleEventId = upd.rows[0]?.google_event_id;
      if (safeStatus === 'canceled' && googleEventId && isGoogleOAuthConfigured()) {
        try {
          const orgTok = await query(
            `SELECT google_calendar_refresh_token_enc, COALESCE(google_calendar_id, 'primary') AS calendar_id
             FROM public.organizations WHERE id = $1::uuid AND google_calendar_refresh_token_enc IS NOT NULL LIMIT 1;`,
            [orgId]
          );
          const enc = orgTok.rows[0]?.google_calendar_refresh_token_enc;
          if (enc) {
            await deleteGoogleCalendarEvent({
              refreshToken: decryptTenantSecret(String(enc)),
              eventId: String(googleEventId),
              calendarId: String(orgTok.rows[0]?.calendar_id || 'primary'),
            });
          }
        } catch (gErr) {
          console.warn('[Agenda Appointments] Falha ao remover evento no Google Calendar:', gErr);
        }
      }
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    if (error.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[Agenda Appointments API] Erro no POST:', error);
    return NextResponse.json({ error: error.message || 'Erro interno' }, { status: 500 });
  }
}
