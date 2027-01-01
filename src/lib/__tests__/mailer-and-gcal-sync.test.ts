import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

process.env.AUTH_SECRET = 'test-auth-secret-32-bytes-minimum-key';

vi.mock('@/lib/db', () => ({
  query: vi.fn(),
}));

const mockSchedulerQuery = vi.fn();
vi.mock('@/lib/scheduler-sync', () => ({
  getSchedulerPool: () => ({ query: mockSchedulerQuery }),
}));

import { query } from '@/lib/db';
import { encryptTenantSecret } from '@/lib/secret-box';
import {
  isTransactionalEmailConfigured,
  sendTransactionalEmail,
} from '@/lib/mailer';
import {
  updateGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  listGoogleCalendarEvents,
  syncOrganizationGoogleCalendar,
} from '@/lib/google-calendar';

const mockQuery = query as ReturnType<typeof vi.fn>;

describe('mailer.ts — envio transacional opcional (Resend / SMTP)', () => {
  const savedEnv: Record<string, string | undefined> = {};
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    for (const k of ['RESEND_API_KEY', 'MAIL_FROM', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD']) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('retorna configured=false sem erro quando nenhum provedor está configurado', async () => {
    expect(isTransactionalEmailConfigured()).toBe(false);
    const res = await sendTransactionalEmail({
      to: 'cliente@empresa.com',
      subject: 'Teste',
      text: 'Corpo',
    });
    expect(res).toEqual({ configured: false, sent: false });
  });

  it('envia via Resend API quando RESEND_API_KEY está configurada', async () => {
    process.env.RESEND_API_KEY = 're_test_123456';
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    globalThis.fetch = fetchMock as any;

    expect(isTransactionalEmailConfigured()).toBe(true);
    const res = await sendTransactionalEmail({
      to: 'cliente@empresa.com',
      subject: 'Bem-vindo',
      text: 'Sua senha provisória',
    });
    expect(res).toEqual({ configured: true, sent: true, provider: 'resend' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.resend.com/emails');
  });
});

describe('google-calendar.ts — sincronização bidirecional push/pull/update/delete', () => {
  const savedEnv: Record<string, string | undefined> = {};
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    for (const k of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']) {
      savedEnv[k] = process.env[k];
    }
    process.env.GOOGLE_CLIENT_ID = 'google-client-id-test';
    process.env.GOOGLE_CLIENT_SECRET = 'google-client-secret-test';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('updateGoogleCalendarEvent e deleteGoogleCalendarEvent enviam PATCH e DELETE autenticados', async () => {
    const fetchMock = vi
      .fn()
      // refresh token (update)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: 'atk_1' }) })
      // PATCH event
      .mockResolvedValueOnce({ ok: true })
      // refresh token (delete)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: 'atk_2' }) })
      // DELETE event
      .mockResolvedValueOnce({ ok: true, status: 204 });
    globalThis.fetch = fetchMock as any;

    const patched = await updateGoogleCalendarEvent({
      refreshToken: 'rtk_1',
      eventId: 'gev_1',
      date: '2027-01-10',
      time: '14:00',
      durationMinutes: 45,
    });
    const deleted = await deleteGoogleCalendarEvent({
      refreshToken: 'rtk_1',
      eventId: 'gev_1',
    });

    expect(patched).toBe(true);
    expect(deleted).toBe(true);
    expect(fetchMock.mock.calls[1][1].method).toBe('PATCH');
    expect(fetchMock.mock.calls[3][1].method).toBe('DELETE');
  });

  it('listGoogleCalendarEvents normaliza eventos e syncOrganizationGoogleCalendar faz push + pull + cancelamento', async () => {
    const enc = encryptTenantSecret('rtk_org');
    mockQuery
      // SELECT refresh token
      .mockResolvedValueOnce({ rows: [{ google_calendar_refresh_token_enc: enc, calendar_id: 'primary' }] })
      // SELECT unsynced appointments (1 para push)
      .mockResolvedValueOnce({
        rows: [{
          id: 'apt-local-1',
          service_name: 'Corte',
          date: '2027-01-05',
          time: '10:00',
          duration_minutes: 30,
          location: 'Unidade 1',
          lead_name: 'João',
        }],
      })
      // UPDATE appointments google_event_id
      .mockResolvedValueOnce({ rows: [] })
      // SELECT existing google_event_id map (inclui gev_cancelado)
      .mockResolvedValueOnce({
        rows: [{ id: 'apt-ext-old', google_event_id: 'gev_cancelado', status: 'confirmed' }],
      })
      // SELECT Google Sync lead
      .mockResolvedValueOnce({ rows: [{ id: 'lead-gcal-1' }] })
      // INSERT pulled event
      .mockResolvedValueOnce({ rows: [] })
      // UPDATE canceled event
      .mockResolvedValueOnce({ rows: [] });

    const fetchMock = vi
      .fn()
      // push refresh token
      .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: 'atk' }) })
      // push POST event
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'gev_pushed_1' }) })
      // pull refresh token
      .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: 'atk' }) })
      // pull GET events
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          items: [
            {
              id: 'gev_novo_ext',
              summary: 'Reunião Externa',
              status: 'confirmed',
              start: { dateTime: '2027-01-06T15:00:00-03:00' },
              end: { dateTime: '2027-01-06T16:00:00-03:00' },
            },
            {
              id: 'gev_cancelado',
              summary: 'Cancelado no Google',
              status: 'cancelled',
            },
          ],
        }),
      });
    globalThis.fetch = fetchMock as any;

    const summary = await syncOrganizationGoogleCalendar('org-1');
    expect(summary).toEqual({ pushed: 1, pulled: 1, canceled: 1 });
  });

  it('listGoogleCalendarEvents normaliza eventos de horário e dia inteiro', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: 'atk' }) })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          items: [
            { id: 'e1', summary: 'Consulta', status: 'confirmed', start: { dateTime: '2027-01-06T10:00:00-03:00' } },
            { id: 'e2', summary: 'Feriado', status: 'confirmed', start: { date: '2027-01-07' } },
          ],
        }),
      });
    globalThis.fetch = fetchMock as any;

    const events = await listGoogleCalendarEvents({
      refreshToken: 'rtk_x',
      timeMinIso: '2027-01-01T00:00:00Z',
      timeMaxIso: '2027-01-31T00:00:00Z',
    });
    expect(events).toHaveLength(2);
    expect(events[1].startIso).toBe('2027-01-07T09:00:00-03:00');
  });

  it('syncOrganizationGoogleCalendar sincroniza agendamentos da Vitrine Pública (alllogic_scheduler) via scheduler_google_links', async () => {
    const prevSchedUrl = process.env.SCHEDULER_DATABASE_URL;
    process.env.SCHEDULER_DATABASE_URL = 'postgresql://mock:mock@localhost:5432/scheduler';
    mockQuery.mockReset();
    mockSchedulerQuery.mockReset();
    const enc = encryptTenantSecret('rtk_org');
    try {
      mockQuery
        // SELECT org + slug
        .mockResolvedValueOnce({
          rows: [{ slug: 'alllogic', google_calendar_refresh_token_enc: enc, calendar_id: 'primary' }],
        })
        // SELECT unsynced appointments (vazio)
        .mockResolvedValueOnce({ rows: [] })
        // CREATE TABLE scheduler_google_links
        .mockResolvedValueOnce({ rows: [] })
        // SELECT existing scheduler_google_links
        .mockResolvedValueOnce({ rows: [] })
        // INSERT scheduler_google_links para agendamento id=30
        .mockResolvedValueOnce({ rows: [] })
        // SELECT existing appointments (Step 2)
        .mockResolvedValueOnce({ rows: [] });

      mockSchedulerQuery
        // SELECT estabelecimento
        .mockResolvedValueOnce({ rows: [{ id: 2, nome: 'AllLogic Online' }] })
        // SELECT agendamentos vitrine
        .mockResolvedValueOnce({
          rows: [{
            id: 30,
            cliente_nome: 'Maria Teste',
            data: '2027-01-04',
            hora: '09:00',
            status: 'agendado',
            profissional: 'Dr. Lucas',
            servico: 'Consultoria IA',
            duracao: 45,
          }],
        });

      const fetchMock = vi
        .fn()
        // push refresh token
        .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: 'atk' }) })
        // push POST event
        .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'gev_sched_30' }) })
        // pull refresh token
        .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: 'atk' }) })
        // pull GET events (retorna o próprio evento recém-criado para confirmar que não duplica)
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            items: [
              {
                id: 'gev_sched_30',
                summary: 'Consultoria IA — Maria Teste',
                status: 'confirmed',
                start: { dateTime: '2027-01-04T09:00:00-03:00' },
                end: { dateTime: '2027-01-04T09:45:00-03:00' },
              },
            ],
          }),
        });
      globalThis.fetch = fetchMock as any;

      const summary = await syncOrganizationGoogleCalendar('org-1');
      expect(summary).toEqual({ pushed: 1, pulled: 0, canceled: 0 });
    } finally {
      if (prevSchedUrl === undefined) delete process.env.SCHEDULER_DATABASE_URL;
      else process.env.SCHEDULER_DATABASE_URL = prevSchedUrl;
    }
  });
});
