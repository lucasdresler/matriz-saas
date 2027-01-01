import { optionalEnv } from '@/lib/env';
import { query } from '@/lib/db';
import { getSchedulerPool } from '@/lib/scheduler-sync';
import { decryptTenantSecret } from '@/lib/secret-box';

let schedulerLinksTableReady = false;

export async function ensureSchedulerGoogleLinksTable(): Promise<void> {
  if (schedulerLinksTableReady && process.env.VITEST !== 'true') return;
  await query(
    `CREATE TABLE IF NOT EXISTS public.scheduler_google_links (
       organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
       scheduler_agendamento_id INTEGER NOT NULL,
       google_event_id VARCHAR(255) NOT NULL,
       last_date VARCHAR(10) NOT NULL,
       last_time VARCHAR(5) NOT NULL,
       last_status VARCHAR(32) NOT NULL,
       updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
       PRIMARY KEY (organization_id, scheduler_agendamento_id)
     );`,
    []
  );
  schedulerLinksTableReady = true;
}

export function isGoogleOAuthConfigured(): boolean {
  const clientId = optionalEnv('GOOGLE_CLIENT_ID')?.trim();
  const clientSecret = optionalEnv('GOOGLE_CLIENT_SECRET')?.trim();
  return Boolean(
    clientId &&
    clientSecret &&
    !clientId.startsWith('replace-with-') &&
    !clientSecret.startsWith('replace-with-')
  );
}

export function getGoogleRedirectUri(): string {
  const explicit = optionalEnv('GOOGLE_REDIRECT_URI')?.trim();
  if (explicit) return explicit;
  const appBase = (optionalEnv('APP_URL_BASE') || 'https://hub.agillex.com.br').replace(/\/+$/, '');
  return `${appBase}/api/agenda/google/callback`;
}

export function buildGoogleCalendarAuthUrl(state: string): string | null {
  if (!isGoogleOAuthConfigured()) return null;
  const params = new URLSearchParams({
    client_id: optionalEnv('GOOGLE_CLIENT_ID')!,
    redirect_uri: getGoogleRedirectUri(),
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    scope: 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/userinfo.email',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeGoogleAuthCode(code: string): Promise<{
  accessToken: string;
  refreshToken?: string;
  email?: string;
}> {
  if (!isGoogleOAuthConfigured()) {
    throw new Error('GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET não estão configurados.');
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({
      code,
      client_id: optionalEnv('GOOGLE_CLIENT_ID')!,
      client_secret: optionalEnv('GOOGLE_CLIENT_SECRET')!,
      redirect_uri: getGoogleRedirectUri(),
      grant_type: 'authorization_code',
    }).toString(),
  });

  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(`Falha ao trocar código OAuth Google (${res.status}): ${err.slice(0, 150)}`);
  }

  const json = await res.json();
  let email: string | undefined;

  if (json.access_token) {
    const profileRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${json.access_token}` },
      signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    if (profileRes?.ok) {
      const profile = await profileRes.json().catch(() => null);
      if (profile?.email) email = String(profile.email);
    }
  }

  return {
    accessToken: String(json.access_token),
    refreshToken: json.refresh_token ? String(json.refresh_token) : undefined,
    email,
  };
}

export async function refreshGoogleAccessToken(refreshToken: string): Promise<string> {
  if (!isGoogleOAuthConfigured()) {
    throw new Error('Credenciais Google OAuth ausentes.');
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({
      client_id: optionalEnv('GOOGLE_CLIENT_ID')!,
      client_secret: optionalEnv('GOOGLE_CLIENT_SECRET')!,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }).toString(),
  });

  if (!res.ok) {
    throw new Error(`Falha ao renovar token Google (HTTP ${res.status})`);
  }
  const json = await res.json();
  return String(json.access_token);
}

export async function createGoogleCalendarEvent(params: {
  refreshToken: string;
  calendarId?: string;
  summary: string;
  description?: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  durationMinutes: number;
  location?: string;
}): Promise<{ eventId: string } | null> {
  const accessToken = await refreshGoogleAccessToken(params.refreshToken);
  const startIso = `${params.date}T${params.time.length === 5 ? params.time : params.time.slice(0, 5)}:00`;
  const startDate = new Date(`${startIso}-03:00`);
  if (Number.isNaN(startDate.getTime())) return null;
  const endDate = new Date(startDate.getTime() + (params.durationMinutes || 30) * 60_000);

  const calendarId = params.calendarId || 'primary';
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        summary: params.summary,
        description: params.description || 'Agendamento sincronizado pelo Agillex Agenda',
        location: params.location || undefined,
        start: { dateTime: startDate.toISOString(), timeZone: 'America/Sao_Paulo' },
        end: { dateTime: endDate.toISOString(), timeZone: 'America/Sao_Paulo' },
      }),
    }
  );
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  return data?.id ? { eventId: String(data.id) } : null;
}

export async function updateGoogleCalendarEvent(params: {
  refreshToken: string;
  eventId: string;
  calendarId?: string;
  date: string;
  time: string;
  durationMinutes?: number;
  summary?: string;
}): Promise<boolean> {
  const accessToken = await refreshGoogleAccessToken(params.refreshToken);
  const cleanTime = params.time.length === 5 ? params.time : params.time.slice(0, 5);
  const startDate = new Date(`${params.date}T${cleanTime}:00-03:00`);
  if (Number.isNaN(startDate.getTime())) return false;
  const endDate = new Date(startDate.getTime() + (params.durationMinutes || 30) * 60_000);

  const calendarId = params.calendarId || 'primary';
  const payload: Record<string, unknown> = {
    start: { dateTime: startDate.toISOString(), timeZone: 'America/Sao_Paulo' },
    end: { dateTime: endDate.toISOString(), timeZone: 'America/Sao_Paulo' },
  };
  if (params.summary) payload.summary = params.summary;

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(params.eventId)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify(payload),
    }
  );
  return res.ok;
}

export async function deleteGoogleCalendarEvent(params: {
  refreshToken: string;
  eventId: string;
  calendarId?: string;
}): Promise<boolean> {
  const accessToken = await refreshGoogleAccessToken(params.refreshToken);
  const calendarId = params.calendarId || 'primary';
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(params.eventId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10000),
    }
  );
  return res.ok || res.status === 404 || res.status === 410;
}

export interface ExternalGoogleCalendarEvent {
  id: string;
  summary: string;
  status: string;
  startIso: string;
  endIso?: string;
}

export async function listGoogleCalendarEvents(params: {
  refreshToken: string;
  calendarId?: string;
  timeMinIso: string;
  timeMaxIso: string;
}): Promise<ExternalGoogleCalendarEvent[]> {
  const accessToken = await refreshGoogleAccessToken(params.refreshToken);
  const calendarId = params.calendarId || 'primary';
  const qs = new URLSearchParams({
    singleEvents: 'true',
    showDeleted: 'true',
    maxResults: '100',
    timeMin: params.timeMinIso,
    timeMax: params.timeMaxIso,
  });

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${qs.toString()}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10000),
    }
  );
  if (!res.ok) return [];
  const data = await res.json().catch(() => null);
  const items = Array.isArray(data?.items) ? data.items : [];

  return items
    .filter((ev: any) => ev?.id && (ev?.start?.dateTime || ev?.start?.date || ev?.status === 'cancelled'))
    .map((ev: any) => ({
      id: String(ev.id),
      summary: String(ev.summary || 'Compromisso Google Agenda'),
      status: String(ev.status || 'confirmed'),
      startIso: String(ev.start?.dateTime || (ev.start?.date ? `${ev.start.date}T09:00:00-03:00` : '')),
      endIso: ev.end?.dateTime ? String(ev.end.dateTime) : undefined,
    }));
}

function toSaoPauloDateTime(iso: string): { date: string; time: string } | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const sp = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const map: Record<string, string> = {};
  for (const p of sp) map[p.type] = p.value;
  if (!map.year || !map.month || !map.day || !map.hour || !map.minute) return null;
  const hour = map.hour === '24' ? '00' : map.hour;
  return {
    date: `${map.year}-${map.month}-${map.day}`,
    time: `${hour}:${map.minute}`,
  };
}

/**
 * Sincronização bidirecional para uma organização conectada via Google OAuth:
 * 1) Push: envia agendamentos locais ainda não sincronizados para o Google Calendar.
 * 2) Pull: importa novos eventos externos e atualiza cancelamentos vindos do Google Calendar.
 */
export async function syncOrganizationGoogleCalendar(
  organizationId: string
): Promise<{ pushed: number; pulled: number; canceled: number }> {
  if (!isGoogleOAuthConfigured()) return { pushed: 0, pulled: 0, canceled: 0 };

  const orgRes = await query(
    `SELECT slug, google_calendar_refresh_token_enc, COALESCE(google_calendar_id, 'primary') AS calendar_id
     FROM public.organizations
     WHERE id = $1::uuid AND google_calendar_refresh_token_enc IS NOT NULL
     LIMIT 1;`,
    [organizationId]
  );

  const encToken = orgRes.rows[0]?.google_calendar_refresh_token_enc;
  if (!encToken) return { pushed: 0, pulled: 0, canceled: 0 };

  const orgSlug = orgRes.rows[0]?.slug ? String(orgRes.rows[0].slug) : '';
  const refreshToken = decryptTenantSecret(String(encToken));
  const calendarId = String(orgRes.rows[0]?.calendar_id || 'primary');
  let pushed = 0;
  let pulled = 0;
  let canceled = 0;

  // 1A. Push de agendamentos nativos ainda não enviados ao Google Calendar
  const unsynced = await query(
    `SELECT a.id, a.service_name, a.appointment_date::text AS date,
            to_char(a.appointment_time, 'HH24:MI') AS time,
            COALESCE(a.duration_minutes, 45) AS duration_minutes,
            a.location,
            COALESCE(l.name, 'Cliente') AS lead_name
     FROM public.appointments a
     LEFT JOIN public.leads l ON l.id = a.lead_id
     WHERE a.organization_id = $1::uuid
       AND COALESCE(a.google_synced, false) = false
       AND a.google_event_id IS NULL
       AND COALESCE(a.status, 'confirmed') IN ('confirmed', 'pending')
       AND a.appointment_date >= CURRENT_DATE - INTERVAL '1 day'
     LIMIT 30;`,
    [organizationId]
  );

  for (const row of unsynced.rows) {
    const created = await createGoogleCalendarEvent({
      refreshToken,
      calendarId,
      summary: `${row.service_name} — ${row.lead_name}`,
      description: `Agendamento Agillex Agenda (${row.lead_name})`,
      date: row.date,
      time: row.time,
      durationMinutes: Number(row.duration_minutes || 45),
      location: row.location || undefined,
    }).catch(() => null);

    if (created?.eventId) {
      await query(
        `UPDATE public.appointments
         SET google_event_id = $1, google_synced = true
         WHERE id = $2::uuid AND organization_id = $3::uuid;`,
        [created.eventId, row.id, organizationId]
      );
      pushed += 1;
    }
  }

  // 1B. Sincronização de agendamentos da Vitrine Pública (alllogic_scheduler)
  const linkedSchedulerByGoogleId = new Map<
    string,
    { schedId: number; lastStatus: string }
  >();
  let schedulerPoolRef: ReturnType<typeof getSchedulerPool> | null = null;
  let schedulerEstabId: number | null = null;

  if (orgSlug && optionalEnv('SCHEDULER_DATABASE_URL')?.trim()) {
    try {
      await ensureSchedulerGoogleLinksTable();
      const existingLinksRes = await query(
        `SELECT scheduler_agendamento_id, google_event_id, last_date, last_time, last_status
         FROM public.scheduler_google_links
         WHERE organization_id = $1::uuid;`,
        [organizationId]
      );
      const linksBySchedId = new Map<
        number,
        { googleEventId: string; lastDate: string; lastTime: string; lastStatus: string }
      >();
      for (const l of existingLinksRes.rows) {
        const sid = Number(l.scheduler_agendamento_id);
        const gid = String(l.google_event_id);
        const lStatus = String(l.last_status || 'agendado');
        linksBySchedId.set(sid, {
          googleEventId: gid,
          lastDate: String(l.last_date || ''),
          lastTime: String(l.last_time || ''),
          lastStatus: lStatus,
        });
        linkedSchedulerByGoogleId.set(gid, { schedId: sid, lastStatus: lStatus });
      }

      schedulerPoolRef = getSchedulerPool();
      const estabRes = await schedulerPoolRef.query(
        'SELECT id, nome FROM estabelecimento WHERE slug = $1 LIMIT 1;',
        [orgSlug]
      );
      if (estabRes.rows[0]?.id) {
        schedulerEstabId = Number(estabRes.rows[0].id);
        const estabNome = String(estabRes.rows[0]?.nome || orgSlug);
        const agRes = await schedulerPoolRef.query(
          `SELECT a.id, a.cliente_nome, a.data::text AS data, a.hora::text AS hora,
                  LOWER(COALESCE(a.status, 'agendado')) AS status,
                  COALESCE(a.profissional_nome_snapshot, p.nome, 'Especialista') AS profissional,
                  COALESCE(string_agg(COALESCE(ags.nome_servico, s.nome), ', '), 'Atendimento') AS servico,
                  COALESCE(sum(COALESCE(ags.duracao_minutos, s.duracao_minutos, 30)), 30)::int AS duracao
           FROM agendamento a
           LEFT JOIN profissional p ON p.id = a.profissional_id
           LEFT JOIN agendamento_servico ags ON ags.agendamento_id = a.id
           LEFT JOIN servico s ON s.id = ags.servico_id
           WHERE a.estabelecimento_id = $1
             AND a.data >= to_char(CURRENT_DATE - INTERVAL '1 day', 'YYYY-MM-DD')
           GROUP BY a.id, a.cliente_nome, a.data, a.hora, a.status, a.profissional_nome_snapshot, p.nome
           ORDER BY a.data ASC, a.hora ASC
           LIMIT 60;`,
          [schedulerEstabId]
        );

        for (const row of agRes.rows) {
          const schedId = Number(row.id);
          const dateStr = String(row.data || '').slice(0, 10);
          const timeStr = String(row.hora || '09:00').slice(0, 5);
          const statusStr = String(row.status || 'agendado').toLowerCase();
          const isCanceled = statusStr === 'cancelado' || statusStr === 'canceled';
          const link = linksBySchedId.get(schedId);

          if (!link && !isCanceled) {
            const created = await createGoogleCalendarEvent({
              refreshToken,
              calendarId,
              summary: `${row.servico} — ${row.cliente_nome || 'Cliente'}`,
              description: `Vitrine Agillex Agenda • Profissional: ${row.profissional} (${estabNome})`,
              date: dateStr,
              time: timeStr,
              durationMinutes: Number(row.duracao || 30),
              location: estabNome,
            }).catch(() => null);

            if (created?.eventId) {
              await query(
                `INSERT INTO public.scheduler_google_links (
                   organization_id, scheduler_agendamento_id, google_event_id,
                   last_date, last_time, last_status, updated_at
                 ) VALUES ($1::uuid, $2, $3, $4, $5, $6, timezone('utc', now()))
                 ON CONFLICT (organization_id, scheduler_agendamento_id)
                 DO UPDATE SET google_event_id = EXCLUDED.google_event_id,
                               last_date = EXCLUDED.last_date,
                               last_time = EXCLUDED.last_time,
                               last_status = EXCLUDED.last_status,
                               updated_at = timezone('utc', now());`,
                [organizationId, schedId, created.eventId, dateStr, timeStr, statusStr]
              );
              linkedSchedulerByGoogleId.set(created.eventId, { schedId, lastStatus: statusStr });
              pushed += 1;
            }
          } else if (link && isCanceled && link.lastStatus !== 'cancelado' && link.lastStatus !== 'canceled') {
            const deleted = await deleteGoogleCalendarEvent({
              refreshToken,
              eventId: link.googleEventId,
              calendarId,
            }).catch(() => false);
            if (deleted) {
              await query(
                `UPDATE public.scheduler_google_links
                 SET last_status = 'cancelado', updated_at = timezone('utc', now())
                 WHERE organization_id = $1::uuid AND scheduler_agendamento_id = $2;`,
                [organizationId, schedId]
              );
              linkedSchedulerByGoogleId.set(link.googleEventId, { schedId, lastStatus: 'cancelado' });
              canceled += 1;
            }
          } else if (link && !isCanceled && (link.lastDate !== dateStr || link.lastTime !== timeStr)) {
            const patched = await updateGoogleCalendarEvent({
              refreshToken,
              eventId: link.googleEventId,
              calendarId,
              date: dateStr,
              time: timeStr,
              durationMinutes: Number(row.duracao || 30),
            }).catch(() => false);
            if (patched) {
              await query(
                `UPDATE public.scheduler_google_links
                 SET last_date = $1, last_time = $2, last_status = $3, updated_at = timezone('utc', now())
                 WHERE organization_id = $4::uuid AND scheduler_agendamento_id = $5;`,
                [dateStr, timeStr, statusStr, organizationId, schedId]
              );
            }
          }
        }
      }
    } catch (schedErr) {
      console.warn('[GoogleCalendar] Aviso ao sincronizar agendamentos da vitrine:', schedErr);
    }
  }

  // 2. Pull de eventos externos dos próximos 30 dias
  const now = new Date();
  const timeMinIso = new Date(now.getTime() - 24 * 3600_000).toISOString();
  const timeMaxIso = new Date(now.getTime() + 30 * 24 * 3600_000).toISOString();
  const externalEvents = await listGoogleCalendarEvents({
    refreshToken,
    calendarId,
    timeMinIso,
    timeMaxIso,
  }).catch(() => [] as ExternalGoogleCalendarEvent[]);

  if (externalEvents.length > 0) {
    const existingRes = await query(
      `SELECT id, google_event_id, status
       FROM public.appointments
       WHERE organization_id = $1::uuid AND google_event_id IS NOT NULL;`,
      [organizationId]
    );
    const byGoogleId = new Map<string, { id: string; status: string }>();
    for (const r of existingRes.rows) {
      byGoogleId.set(String(r.google_event_id), { id: String(r.id), status: String(r.status) });
    }

    let syncLeadId: string | null = null;
    const ensureSyncLead = async (): Promise<string> => {
      if (syncLeadId) return syncLeadId;
      const found = await query(
        `SELECT id FROM public.leads
         WHERE organization_id = $1::uuid AND service_interest = 'Google Calendar Sync'
         LIMIT 1;`,
        [organizationId]
      );
      if (found.rows[0]?.id) {
        syncLeadId = String(found.rows[0].id);
        return syncLeadId;
      }
      const createdLead = await query(
        `INSERT INTO public.leads (organization_id, name, phone, status, service_interest)
         VALUES ($1::uuid, 'Agenda Google Calendar', '00000000000', 'agendado', 'Google Calendar Sync')
         RETURNING id;`,
        [organizationId]
      );
      syncLeadId = String(createdLead.rows[0].id);
      return syncLeadId;
    };

    for (const ev of externalEvents) {
      const existing = byGoogleId.get(ev.id);
      const schedLinked = linkedSchedulerByGoogleId.get(ev.id);
      if (ev.status === 'cancelled') {
        if (existing && existing.status !== 'canceled') {
          await query(
            `UPDATE public.appointments SET status = 'canceled' WHERE id = $1::uuid AND organization_id = $2::uuid;`,
            [existing.id, organizationId]
          );
          canceled += 1;
        } else if (
          schedLinked &&
          schedLinked.lastStatus !== 'cancelado' &&
          schedLinked.lastStatus !== 'canceled' &&
          schedulerPoolRef &&
          schedulerEstabId
        ) {
          await schedulerPoolRef.query(
            `UPDATE agendamento SET status = 'cancelado' WHERE id = $1 AND estabelecimento_id = $2;`,
            [schedLinked.schedId, schedulerEstabId]
          );
          await query(
            `UPDATE public.scheduler_google_links
             SET last_status = 'cancelado', updated_at = timezone('utc', now())
             WHERE organization_id = $1::uuid AND scheduler_agendamento_id = $2;`,
            [organizationId, schedLinked.schedId]
          );
          canceled += 1;
        }
        continue;
      }
      if (existing || schedLinked || !ev.startIso) continue;

      const sp = toSaoPauloDateTime(ev.startIso);
      if (!sp) continue;

      let durationMinutes = 60;
      if (ev.endIso) {
        const diff = Math.round((new Date(ev.endIso).getTime() - new Date(ev.startIso).getTime()) / 60_000);
        if (Number.isFinite(diff) && diff >= 15 && diff <= 720) durationMinutes = diff;
      }

      const leadId = await ensureSyncLead();
      await query(
        `INSERT INTO public.appointments (
           organization_id, lead_id, service_name, appointment_date, appointment_time,
           duration_minutes, status, google_event_id, google_synced, notes
         ) VALUES ($1::uuid, $2::uuid, $3, $4::date, $5::time, $6, 'confirmed', $7, true, '[Google Calendar Sync]');`,
        [organizationId, leadId, ev.summary.slice(0, 250), sp.date, sp.time, durationMinutes, ev.id]
      );
      pulled += 1;
    }
  }

  return { pushed, pulled, canceled };
}

function escapeIcsText(text: string): string {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function formatIcsUtc(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export interface IcsEventInput {
  uid: string;
  title: string;
  description?: string;
  location?: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  durationMinutes: number;
}

export function buildIcsFeed(calendarName: string, events: IcsEventInput[]): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//AllLogic Online//Agillex Agenda//PT',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
    'X-WR-TIMEZONE:America/Sao_Paulo',
  ];

  const nowStamp = formatIcsUtc(new Date());

  for (const ev of events) {
    const cleanTime = ev.time.length >= 5 ? ev.time.slice(0, 5) : '09:00';
    const start = new Date(`${ev.date}T${cleanTime}:00-03:00`);
    if (Number.isNaN(start.getTime())) continue;
    const end = new Date(start.getTime() + (ev.durationMinutes || 30) * 60_000);

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${escapeIcsText(ev.uid)}@agillex.com.br`);
    lines.push(`DTSTAMP:${nowStamp}`);
    lines.push(`DTSTART:${formatIcsUtc(start)}`);
    lines.push(`DTEND:${formatIcsUtc(end)}`);
    lines.push(`SUMMARY:${escapeIcsText(ev.title)}`);
    if (ev.description) lines.push(`DESCRIPTION:${escapeIcsText(ev.description)}`);
    if (ev.location) lines.push(`LOCATION:${escapeIcsText(ev.location)}`);
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

export function buildGoogleCalendarTemplateUrl(ev: Omit<IcsEventInput, 'uid'>): string {
  const cleanTime = ev.time.length >= 5 ? ev.time.slice(0, 5) : '09:00';
  const start = new Date(`${ev.date}T${cleanTime}:00-03:00`);
  if (Number.isNaN(start.getTime())) return 'https://calendar.google.com/';
  const end = new Date(start.getTime() + (ev.durationMinutes || 30) * 60_000);

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: ev.title,
    dates: `${formatIcsUtc(start)}/${formatIcsUtc(end)}`,
    details: ev.description || 'Agendamento Agillex Agenda',
    location: ev.location || '',
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
