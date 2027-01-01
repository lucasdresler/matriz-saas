import crypto from 'node:crypto';
import { query } from '@/lib/db';
import { optionalEnv } from '@/lib/env';
import { sendTenantWhatsAppText } from '@/lib/evolution';
import { getOrganizationEntitlements } from '@/lib/plan-entitlements';
import {
  isGoogleOAuthConfigured,
  syncOrganizationGoogleCalendar,
} from '@/lib/google-calendar';
import {
  registerWorkerShutdown,
  unregisterWorkerShutdown,
} from '@/lib/workers/shutdown-coordinator';

const DEFAULT_INTERVAL_SECONDS = 300; // 5 minutos
const DEFAULT_GCAL_INTERVAL_SECONDS = 30; // 30 segundos para sync quase em tempo real
const POLL_MS = 100;

let intervalId: ReturnType<typeof setInterval> | null = null;
let gcalIntervalId: ReturnType<typeof setInterval> | null = null;
let isRunning = false;
let gcalRunning = false;
let started = false;

function formatRuleMessage(
  template: string,
  data: { nome: string; valor: number; vencimento: string; descricao: string; pixCopiaECola?: string }
): string {
  const valorFmt = `R$ ${Number(data.valor || 0).toFixed(2).replace('.', ',')}`;
  const vencFmt = data.vencimento ? data.vencimento.split('-').reverse().join('/') : 'Hoje';
  return template
    .replace(/{nome}/g, data.nome || 'Cliente')
    .replace(/{valor}/g, valorFmt)
    .replace(/{vencimento}/g, vencFmt)
    .replace(/{descricao}/g, data.descricao || 'Serviço')
    .replace(/{pixCopiaECola}/g, data.pixCopiaECola || 'Solicite seu link de fatura');
}

export async function processAgendaRemindersCycle(): Promise<{ schedulerPinged: boolean; hubSent: number }> {
  let schedulerPinged = false;
  let hubSent = 0;

  // 1. Aciona endpoint /cron/lembretes do alllogic-scheduler se disponível
  const schedulerUrl = (optionalEnv('SCHEDULER_INTERNAL_URL') || 'http://alllogic-scheduler:8000').replace(/\/+$/, '');
  const cronSecret = optionalEnv('CRON_SECRET') || 'alllogic-cron-lembretes-2026';
  try {
    const res = await fetch(`${schedulerUrl}/cron/lembretes?token=${encodeURIComponent(cronSecret)}`, {
      signal: AbortSignal.timeout(8000),
    });
    schedulerPinged = res.ok;
  } catch {
    // Normal quando rodando fora da rede Docker de produção
  }

  // 2. Processa lembretes 24h e 2h para agendamentos nativos do Hub (public.appointments)
  try {
    const res24 = await query(
      `SELECT a.id, a.organization_id, a.service_name, a.appointment_date::text AS date,
              to_char(a.appointment_time, 'HH24:MI') AS time,
              COALESCE(l.name, 'Cliente') AS lead_name,
              COALESCE(l.whatsapp, l.phone) AS lead_phone,
              o.name AS org_name
       FROM public.appointments a
       JOIN public.organizations o ON o.id = a.organization_id
       LEFT JOIN public.leads l ON l.id = a.lead_id
       WHERE COALESCE(a.status, 'confirmed') IN ('confirmed', 'pending')
         AND a.reminder_24h_sent_at IS NULL
         AND (a.appointment_date + a.appointment_time) BETWEEN NOW() + INTERVAL '22 hours' AND NOW() + INTERVAL '26 hours'
       LIMIT 50;`
    );

    for (const row of res24.rows) {
      if (!row.lead_phone) continue;
      const msg = `Olá, *${row.lead_name}*! Lembrete do seu horário amanhã (${String(row.date).split('-').reverse().join('/')}) às *${row.time}* na *${row.org_name}* para *${row.service_name}*.`;
      const ok = await sendTenantWhatsAppText(row.organization_id, row.lead_phone, msg).catch(() => false);
      if (ok) {
        await query(`UPDATE public.appointments SET reminder_24h_sent_at = NOW() WHERE id = $1::uuid;`, [row.id]);
        hubSent += 1;
      }
    }

    const res2 = await query(
      `SELECT a.id, a.organization_id, a.service_name, a.appointment_date::text AS date,
              to_char(a.appointment_time, 'HH24:MI') AS time,
              COALESCE(l.name, 'Cliente') AS lead_name,
              COALESCE(l.whatsapp, l.phone) AS lead_phone,
              o.name AS org_name
       FROM public.appointments a
       JOIN public.organizations o ON o.id = a.organization_id
       LEFT JOIN public.leads l ON l.id = a.lead_id
       WHERE COALESCE(a.status, 'confirmed') IN ('confirmed', 'pending')
         AND a.reminder_2h_sent_at IS NULL
         AND (a.appointment_date + a.appointment_time) BETWEEN NOW() + INTERVAL '1 hour' AND NOW() + INTERVAL '3 hours'
       LIMIT 50;`
    );

    for (const row of res2.rows) {
      if (!row.lead_phone) continue;
      const msg = `⏰ Olá, *${row.lead_name}*! Seu atendimento de *${row.service_name}* na *${row.org_name}* é hoje às *${row.time}*. Estamos te esperando!`;
      const ok = await sendTenantWhatsAppText(row.organization_id, row.lead_phone, msg).catch(() => false);
      if (ok) {
        await query(`UPDATE public.appointments SET reminder_2h_sent_at = NOW() WHERE id = $1::uuid;`, [row.id]);
        hubSent += 1;
      }
    }
  } catch (err) {
    console.warn('[ModulesWorker] Falha ao processar lembretes de agenda:', err);
  }

  return { schedulerPinged, hubSent };
}

export async function processCobrancaReguaCycle(): Promise<number> {
  let sentCount = 0;
  try {
    const res = await query(
      `SELECT i.id, i.organization_id, i.asaas_payment_id, i.customer_name, i.customer_phone,
              i.description, i.amount::float AS amount, i.due_date::text AS due_date, i.status,
              i.pix_copia_cola, i.invoice_url,
              i.preventivo_sent_at, i.vencimento_sent_at, i.atraso_sent_at,
              (i.due_date - CURRENT_DATE)::int AS days_diff
       FROM public.cobranca_invoices i
       WHERE i.status IN ('pending', 'overdue')
         AND i.due_date BETWEEN CURRENT_DATE - INTERVAL '15 days' AND CURRENT_DATE + INTERVAL '3 days'
       ORDER BY i.due_date ASC
       LIMIT 50;`
    );

    for (const inv of res.rows) {
      const daysDiff = Number(inv.days_diff);
      let stage: 'preventivo' | 'vencimento' | 'atraso' | null = null;
      let columnToStamp = '';

      if (daysDiff > 0 && daysDiff <= 2 && !inv.preventivo_sent_at) {
        stage = 'preventivo';
        columnToStamp = 'preventivo_sent_at';
      } else if (daysDiff === 0 && !inv.vencimento_sent_at) {
        stage = 'vencimento';
        columnToStamp = 'vencimento_sent_at';
      } else if (daysDiff <= -2 && !inv.atraso_sent_at) {
        stage = 'atraso';
        columnToStamp = 'atraso_sent_at';
      }

      if (!stage) continue;

      const ruleRes = await query(
        `SELECT message_template, active FROM public.cobranca_rules
         WHERE organization_id = $1::uuid AND stage = $2 LIMIT 1;`,
        [inv.organization_id, stage]
      );
      const rule = ruleRes.rows[0];
      if (rule && !rule.active) continue;

      const defaultTpl =
        stage === 'preventivo'
          ? 'Olá, {nome}! Lembrete: sua fatura de {valor} ({descricao}) vence em {vencimento}.\n\nPix Copia e Cola:\n{pixCopiaECola}'
          : stage === 'vencimento'
            ? 'Olá, {nome}! Sua fatura de {valor} ({descricao}) vence hoje ({vencimento}).\n\nPague via Pix Copia e Cola:\n{pixCopiaECola}'
            : 'Olá, {nome}! Identificamos uma pendência de {valor} ({descricao}) vencida em {vencimento}.\n\nRegularize pelo Pix Copia e Cola:\n{pixCopiaECola}';

      const msg = formatRuleMessage(rule?.message_template || defaultTpl, {
        nome: inv.customer_name,
        valor: Number(inv.amount),
        vencimento: inv.due_date,
        descricao: inv.description,
        pixCopiaECola: inv.pix_copia_cola || inv.invoice_url || '',
      });

      const ok = await sendTenantWhatsAppText(inv.organization_id, inv.customer_phone, msg).catch(() => false);
      if (ok) {
        await query(
          `UPDATE public.cobranca_invoices
           SET ${columnToStamp} = NOW(),
               status = CASE WHEN $2 = 'atraso' THEN 'overdue' ELSE status END,
               updated_at = NOW()
           WHERE id = $1::uuid;`,
          [inv.id, stage]
        );
        await query(
          `INSERT INTO public.cobranca_logs (
             organization_id, customer_name, customer_phone, payment_id, value, due_date, stage, status
           ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, 'sent');`,
          [inv.organization_id, inv.customer_name, inv.customer_phone, inv.asaas_payment_id, inv.amount, inv.due_date, stage]
        ).catch(() => {});
        sentCount += 1;
      }
    }
  } catch (err) {
    console.warn('[ModulesWorker] Falha na régua automática de Cobrança:', err);
  }
  return sentCount;
}

export async function processReputacaoPostAppointmentCycle(): Promise<number> {
  let sentCount = 0;
  try {
    const appBase = (optionalEnv('APP_URL_BASE') || 'https://hub.agillex.com.br').replace(/\/+$/, '');
    const res = await query(
      `SELECT a.id, a.organization_id, a.service_name,
              COALESCE(l.name, 'Cliente') AS customer_name,
              COALESCE(l.whatsapp, l.phone) AS customer_phone,
              COALESCE(rc.business_name, o.name) AS business_name,
              COALESCE(rc.delay_hours, 2) AS delay_hours
       FROM public.appointments a
       JOIN public.organizations o ON o.id = a.organization_id
       JOIN public.reputacao_configs rc ON rc.organization_id = a.organization_id
       LEFT JOIN public.leads l ON l.id = a.lead_id
       WHERE a.status = 'completed'
         AND a.reputation_survey_sent_at IS NULL
         AND rc.auto_send_after_appointment = true
         AND (a.appointment_date + a.appointment_time + (COALESCE(rc.delay_hours, 2) || ' hours')::interval) <= NOW()
       LIMIT 30;`
    );

    for (const row of res.rows) {
      if (!row.customer_phone) continue;
      const ent = await getOrganizationEntitlements(row.organization_id).catch(() => null);
      if (!ent || ent.isTrialExpired || (!ent.isMaster && !ent.allowedModules.includes('reputacao'))) continue;

      const token = crypto.randomBytes(18).toString('base64url');
      const surveyLink = `${appBase}/avaliar/${token}`;
      const msg = `Olá, *${row.customer_name}*! Obrigado pela confiança em *${row.service_name || 'nosso atendimento'}* na *${row.business_name}*.\n\nDe 1 a 5 estrelas ⭐, como foi sua experiência? Responda apenas o número de 1 a 5 ou toque aqui:\n👉 ${surveyLink}`;

      const ok = await sendTenantWhatsAppText(row.organization_id, row.customer_phone, msg).catch(() => false);
      if (ok) {
        await query(
          `INSERT INTO public.reputacao_feedbacks (
             organization_id, customer_name, customer_phone, rating, comment, status, service_name, appointment_id, survey_token
           ) VALUES ($1::uuid, $2, $3, 5, '', 'aguardando_resposta', $4, $5::uuid, $6);`,
          [row.organization_id, row.customer_name, row.customer_phone, row.service_name, row.id, token]
        );
        await query(`UPDATE public.appointments SET reputation_survey_sent_at = NOW() WHERE id = $1::uuid;`, [row.id]);
        sentCount += 1;
      }
    }
  } catch (err) {
    console.warn('[ModulesWorker] Falha no pós-atendimento Reputação:', err);
  }
  return sentCount;
}

export async function processGedExpiryAlertsCycle(): Promise<number> {
  let alertsSent = 0;
  try {
    await query(
      `UPDATE public.ged_documents SET status = 'vencido', updated_at = NOW()
       WHERE expires_at < CURRENT_DATE AND status <> 'vencido';`
    );

    const res = await query(
      `SELECT d.id, d.organization_id, d.title, d.file_name, d.expires_at::text AS expires_at,
              (d.expires_at - CURRENT_DATE)::int AS days_left,
              d.alert_30d_sent_at, d.alert_15d_sent_at, d.alert_5d_sent_at,
              o.whatsapp_phone, o.name AS org_name
       FROM public.ged_documents d
       JOIN public.organizations o ON o.id = d.organization_id
       WHERE d.expires_at IS NOT NULL
         AND d.expires_at BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '30 days'
         AND o.whatsapp_phone IS NOT NULL AND o.whatsapp_phone <> ''
       LIMIT 50;`
    );

    for (const doc of res.rows) {
      const daysLeft = Number(doc.days_left);
      let col = '';
      if (daysLeft <= 5 && !doc.alert_5d_sent_at) col = 'alert_5d_sent_at';
      else if (daysLeft <= 15 && daysLeft > 5 && !doc.alert_15d_sent_at) col = 'alert_15d_sent_at';
      else if (daysLeft <= 30 && daysLeft > 15 && !doc.alert_30d_sent_at) col = 'alert_30d_sent_at';

      if (!col) continue;

      const dateBr = String(doc.expires_at).split('-').reverse().join('/');
      const msg = `⚠️ *Alerta de Vencimento — Agillex GED (${doc.org_name})*\n\nO documento *${doc.title}* (${doc.file_name}) vence em *${daysLeft} dia(s)* (${dateBr}). Providencie a renovação para evitar irregularidades.`;
      const ok = await sendTenantWhatsAppText(doc.organization_id, doc.whatsapp_phone, msg).catch(() => false);
      if (ok) {
        await query(
          `UPDATE public.ged_documents SET ${col} = NOW(), status = 'alerta_vencimento', updated_at = NOW() WHERE id = $1::uuid;`,
          [doc.id]
        );
        alertsSent += 1;
      }
    }
  } catch (err) {
    console.warn('[ModulesWorker] Falha nos alertas de vencimento GED:', err);
  }
  return alertsSent;
}

export async function processGoogleCalendarSyncCycle(): Promise<number> {
  if (!isGoogleOAuthConfigured() || gcalRunning) return 0;
  gcalRunning = true;
  let syncedOrgs = 0;
  try {
    const res = await query(
      `SELECT id FROM public.organizations
       WHERE google_calendar_refresh_token_enc IS NOT NULL
       LIMIT 50;`
    );
    for (const row of res.rows) {
      await syncOrganizationGoogleCalendar(String(row.id)).catch((err) => {
        console.warn('[ModulesWorker] Falha na sincronização Google Calendar:', err);
      });
      syncedOrgs += 1;
    }
  } catch (err) {
    console.warn('[ModulesWorker] Erro ao listar orgs para Google Calendar sync:', err);
  } finally {
    gcalRunning = false;
  }
  return syncedOrgs;
}

export async function runModulesAutomationCycle(): Promise<void> {
  if (isRunning) return;
  isRunning = true;
  try {
    await processAgendaRemindersCycle();
    await processCobrancaReguaCycle();
    await processReputacaoPostAppointmentCycle();
    await processGedExpiryAlertsCycle();
    await processGoogleCalendarSyncCycle();
  } finally {
    isRunning = false;
  }
}

export function startModulesAutomationScheduler(): void {
  if (started) return;
  if (process.env.VITEST === 'true' || process.env.NODE_ENV === 'test') return;
  if (!optionalEnv('DATABASE_URL')) return;

  const rawInterval = optionalEnv('MODULES_AUTOMATION_INTERVAL_SECONDS');
  const intervalSec = rawInterval ? Number.parseInt(rawInterval, 10) : DEFAULT_INTERVAL_SECONDS;
  const intervalMs = (Number.isFinite(intervalSec) && intervalSec > 0 ? intervalSec : DEFAULT_INTERVAL_SECONDS) * 1000;

  const rawGcalInterval = optionalEnv('GOOGLE_CALENDAR_SYNC_INTERVAL_SECONDS');
  const gcalSec = rawGcalInterval ? Number.parseInt(rawGcalInterval, 10) : DEFAULT_GCAL_INTERVAL_SECONDS;
  const gcalMs = (Number.isFinite(gcalSec) && gcalSec >= 10 ? gcalSec : DEFAULT_GCAL_INTERVAL_SECONDS) * 1000;

  intervalId = setInterval(() => {
    void runModulesAutomationCycle();
  }, intervalMs);
  gcalIntervalId = setInterval(() => {
    void processGoogleCalendarSyncCycle();
  }, gcalMs);
  started = true;
  registerWorkerShutdown('modules-automation-worker', () => stopModulesAutomationScheduler());
}

export async function stopModulesAutomationScheduler(timeoutMs = 15_000): Promise<void> {
  if (intervalId !== null) {
    clearInterval(intervalId);
    intervalId = null;
  }
  if (gcalIntervalId !== null) {
    clearInterval(gcalIntervalId);
    gcalIntervalId = null;
  }
  const deadline = Date.now() + timeoutMs;
  while ((isRunning || gcalRunning) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  started = false;
  unregisterWorkerShutdown('modules-automation-worker');
}
