import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { assertSession, assertOrganization, authErrorResponse, extractOrgIdFromQuery } from '@/lib/authz';

export async function GET(req: NextRequest) {
  try {
    const session = await assertSession(req);
    const org = await assertOrganization(session.userId, extractOrgIdFromQuery(req.nextUrl));

    const orgInfo = await query(`SELECT name FROM public.organizations WHERE id = $1::uuid LIMIT 1;`, [org.organizationId]);
    const defaultBusinessName = orgInfo.rows[0]?.name || 'Minha Empresa';

    const cfgRes = await query(
      `SELECT organization_id AS "orgId", business_name AS "businessName",
              google_review_url AS "googleReviewUrl",
              auto_send_after_appointment AS "autoSendAfterAppointment",
              min_rating_for_google AS "minRatingForGoogle",
              COALESCE(city, 'São Paulo e Região') AS city,
              COALESCE(delay_hours, 2) AS "delayHours",
              COALESCE(auto_ai_reply, true) AS "autoAiReply"
       FROM public.reputacao_configs
       WHERE organization_id = $1::uuid
       LIMIT 1;`,
      [org.organizationId]
    ).catch(async () =>
      query(
        `SELECT organization_id AS "orgId", business_name AS "businessName",
                google_review_url AS "googleReviewUrl",
                auto_send_after_appointment AS "autoSendAfterAppointment",
                min_rating_for_google AS "minRatingForGoogle"
         FROM public.reputacao_configs
         WHERE organization_id = $1::uuid
         LIMIT 1;`,
        [org.organizationId]
      )
    );

    const rowCfg = cfgRes.rows[0];
    const config = rowCfg
      ? {
          businessName: rowCfg.businessName,
          googleReviewUrl: rowCfg.googleReviewUrl || '',
          delayHours: Number(rowCfg.delayHours ?? 2),
          city: rowCfg.city || 'São Paulo e Região',
          autoAiReply: rowCfg.autoAiReply !== false,
          autoSendAfterAppointment: Boolean(rowCfg.autoSendAfterAppointment),
        }
      : {
          businessName: defaultBusinessName,
          googleReviewUrl: '',
          delayHours: 2,
          city: 'São Paulo e Região',
          autoAiReply: true,
          autoSendAfterAppointment: true,
        };

    const fbRes = await query(
      `SELECT id, organization_id AS "orgId", customer_name AS "customerName",
              customer_phone AS "customerPhone", rating, comment, status,
              ai_reply AS "aiReply", service_name AS "serviceName",
              COALESCE(google_review_clicked, false) AS "googleReviewClicked",
              to_char(created_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') AS "createdAt"
       FROM public.reputacao_feedbacks
       WHERE organization_id = $1::uuid
       ORDER BY created_at DESC
       LIMIT 100;`,
      [org.organizationId]
    );

    const metricsRes = await query(
      `SELECT COUNT(*) FILTER (WHERE status NOT IN ('enviado', 'aguardando_resposta'))::int AS answered_total,
              COUNT(*) FILTER (WHERE status NOT IN ('enviado', 'aguardando_resposta') AND rating = 5)::int AS five_star_count,
              COUNT(*) FILTER (WHERE status NOT IN ('enviado', 'aguardando_resposta') AND rating >= 4)::int AS promoter_count,
              COUNT(*) FILTER (WHERE status NOT IN ('enviado', 'aguardando_resposta') AND rating <= 3)::int AS detractor_count,
              COUNT(*) FILTER (WHERE status NOT IN ('enviado', 'aguardando_resposta') AND created_at >= date_trunc('month', NOW()))::int AS answered_this_month,
              COALESCE(AVG(rating) FILTER (WHERE status NOT IN ('enviado', 'aguardando_resposta')), 0)::float AS avg_rating
       FROM public.reputacao_feedbacks
       WHERE organization_id = $1::uuid;`,
      [org.organizationId]
    );

    const m = metricsRes.rows[0] || {};
    const answeredTotal = Number(m.answered_total ?? 0);
    const promoterCount = Number(m.promoter_count ?? 0);

    return NextResponse.json({
      success: true,
      config,
      feedbacks: fbRes.rows,
      metrics: {
        answeredTotal,
        fiveStarCount: Number(m.five_star_count ?? 0),
        answeredThisMonth: Number(m.answered_this_month ?? 0),
        promotersPct: answeredTotal > 0 ? Math.round((promoterCount / answeredTotal) * 1000) / 10 : 0,
        detractorsCount: Number(m.detractor_count ?? 0),
        averageRating: answeredTotal > 0 ? Number(Number(m.avg_rating || 0).toFixed(1)) : 0,
      },
    });
  } catch (error: any) {
    if (error?.name === 'AuthError') return authErrorResponse(error);
    console.error('[ReputacaoState GET]', error);
    return NextResponse.json({ error: 'Erro ao carregar dados de Reputação.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await assertSession(req);
    const body = await req.json();
    const org = await assertOrganization(session.userId, typeof body?.orgId === 'string' ? body.orgId : null);

    if (body?.action === 'save_config') {
      const saved = await query(
        `INSERT INTO public.reputacao_configs (
           organization_id, business_name, google_review_url, auto_send_after_appointment, min_rating_for_google, city, delay_hours, auto_ai_reply, updated_at
         ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, NOW())
         ON CONFLICT (organization_id) DO UPDATE SET
           business_name = EXCLUDED.business_name,
           google_review_url = EXCLUDED.google_review_url,
           auto_send_after_appointment = EXCLUDED.auto_send_after_appointment,
           min_rating_for_google = EXCLUDED.min_rating_for_google,
           city = EXCLUDED.city,
           delay_hours = EXCLUDED.delay_hours,
           auto_ai_reply = EXCLUDED.auto_ai_reply,
           updated_at = NOW()
         RETURNING organization_id AS "orgId", business_name AS "businessName",
                   google_review_url AS "googleReviewUrl",
                   auto_send_after_appointment AS "autoSendAfterAppointment",
                   min_rating_for_google AS "minRatingForGoogle",
                   city, delay_hours AS "delayHours", auto_ai_reply AS "autoAiReply";`,
        [
          org.organizationId,
          String(body.businessName || 'Minha Empresa').slice(0, 255),
          String(body.googleReviewUrl || ''),
          body.autoSendAfterAppointment !== false,
          Number(body.minRatingForGoogle || 4),
          String(body.city || 'São Paulo e Região').slice(0, 150),
          Math.max(0, Math.min(72, Number(body.delayHours ?? 2))),
          body.autoAiReply !== false,
        ]
      );
      return NextResponse.json({ success: true, config: saved.rows[0] });
    }

    if (body?.action === 'add_feedback') {
      const inserted = await query(
        `INSERT INTO public.reputacao_feedbacks (
           organization_id, customer_name, customer_phone, rating, comment, status, service_name
         ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7)
         RETURNING id, organization_id AS "orgId", customer_name AS "customerName",
                   customer_phone AS "customerPhone", rating, comment, status,
                   ai_reply AS "aiReply", service_name AS "serviceName",
                   to_char(created_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') AS "createdAt";`,
        [
          org.organizationId,
          String(body.customerName || 'Cliente').slice(0, 255),
          String(body.customerPhone || '').slice(0, 50),
          Math.min(5, Math.max(1, Number(body.rating || 5))),
          String(body.comment || ''),
          String(body.status || 'enviado').slice(0, 30),
          body.serviceName ? String(body.serviceName).slice(0, 255) : null,
        ]
      );
      return NextResponse.json({ success: true, feedback: inserted.rows[0] });
    }

    if (body?.action === 'save_reply' && body?.feedbackId) {
      const updated = await query(
        `UPDATE public.reputacao_feedbacks
         SET ai_reply = $1, status = 'respondido', replied_at = NOW()
         WHERE id = $2::uuid AND organization_id = $3::uuid
         RETURNING id, ai_reply AS "aiReply", status;`,
        [String(body.aiReply || ''), body.feedbackId, org.organizationId]
      );
      if (updated.rowCount === 0) return NextResponse.json({ error: 'Feedback não encontrado.' }, { status: 404 });
      return NextResponse.json({ success: true, feedback: updated.rows[0] });
    }

    return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 });
  } catch (error: any) {
    if (error?.name === 'AuthError') return authErrorResponse(error);
    console.error('[ReputacaoState POST]', error);
    return NextResponse.json({ error: 'Erro ao salvar dados de Reputação.' }, { status: 500 });
  }
}
