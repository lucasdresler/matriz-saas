import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { getSchedulerPool } from '@/lib/scheduler-sync';
import { buildIcsFeed, type IcsEventInput } from '@/lib/google-calendar';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  if (!token || token.length < 16) {
    return NextResponse.json({ error: 'Token de calendário inválido.' }, { status: 400 });
  }

  try {
    const orgRes = await query(
      `SELECT id, name, slug FROM public.organizations WHERE calendar_feed_token = $1 LIMIT 1;`,
      [token]
    );
    const org = orgRes.rows[0];
    if (!org) {
      return NextResponse.json({ error: 'Calendário não encontrado.' }, { status: 404 });
    }

    const events: IcsEventInput[] = [];

    const localRes = await query(
      `SELECT a.id, COALESCE(l.name, 'Cliente') AS lead_name, a.service_name,
              a.appointment_date::text AS date,
              to_char(a.appointment_time, 'HH24:MI') AS time,
              COALESCE(a.duration_minutes, 30) AS duration_minutes,
              a.location
       FROM public.appointments a
       LEFT JOIN public.leads l ON l.id = a.lead_id
       WHERE a.organization_id = $1::uuid
         AND COALESCE(a.status, 'confirmed') NOT IN ('canceled', 'cancelado')
       ORDER BY a.appointment_date DESC
       LIMIT 200;`,
      [org.id]
    );

    for (const r of localRes.rows) {
      events.push({
        uid: String(r.id),
        title: `${r.service_name} — ${r.lead_name}`,
        description: `Agendamento Agillex Agenda (${org.name})`,
        location: r.location || org.name,
        date: String(r.date),
        time: String(r.time || '09:00'),
        durationMinutes: Number(r.duration_minutes || 30),
      });
    }

    try {
      const pool = getSchedulerPool();
      const estabRes = await pool.query('SELECT id FROM estabelecimento WHERE slug = $1 LIMIT 1;', [org.slug]);
      const estabId = estabRes.rows[0]?.id;
      if (estabId) {
        const agRes = await pool.query(
          `SELECT a.id, a.cliente_nome, a.data::text AS data, a.hora::text AS hora,
                  COALESCE(a.profissional_nome_snapshot, 'Profissional') AS profissional,
                  COALESCE(string_agg(COALESCE(ags.nome_servico, s.nome), ', '), 'Atendimento') AS servico,
                  COALESCE(sum(COALESCE(ags.duracao_minutos, s.duracao_minutos, 30)), 30)::int AS duracao
           FROM agendamento a
           LEFT JOIN agendamento_servico ags ON ags.agendamento_id = a.id
           LEFT JOIN servico s ON s.id = ags.servico_id
           WHERE a.estabelecimento_id = $1
             AND COALESCE(LOWER(a.status), 'confirmado') <> 'cancelado'
           GROUP BY a.id, a.cliente_nome, a.data, a.hora, a.profissional_nome_snapshot
           ORDER BY a.data DESC
           LIMIT 200;`,
          [estabId]
        );
        for (const r of agRes.rows) {
          events.push({
            uid: `sched-${r.id}`,
            title: `${r.servico} — ${r.cliente_nome || 'Cliente'}`,
            description: `Profissional: ${r.profissional}`,
            location: org.name,
            date: String(r.data),
            time: String(r.hora || '09:00').slice(0, 5),
            durationMinutes: Number(r.duracao || 30),
          });
        }
      }
    } catch {
      // Scheduler DB opcional no ambiente local/unitário
    }

    const ics = buildIcsFeed(`Agillex Agenda — ${org.name}`, events);
    return new NextResponse(ics, {
      status: 200,
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `inline; filename="agillex-${org.slug}.ics"`,
        'Cache-Control': 'no-cache, max-age=0',
      },
    });
  } catch (error) {
    console.error('[Agenda Calendar Feed GET]', error);
    return NextResponse.json({ error: 'Erro ao gerar feed iCalendar.' }, { status: 500 });
  }
}
