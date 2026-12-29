import { optionalEnv } from '@/lib/env';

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
