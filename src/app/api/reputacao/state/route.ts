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
              min_rating_for_google AS "minRatingForGoogle"
       FROM public.reputacao_configs
       WHERE organization_id = $1::uuid
       LIMIT 1;`,
      [org.organizationId]
    );

    const config = cfgRes.rows[0]
      ? {
          businessName: cfgRes.rows[0].businessName,
          googleReviewUrl: cfgRes.rows[0].googleReviewUrl || '',
          delayHours: 2,
          city: 'São Paulo',
          autoAiReply: Boolean(cfgRes.rows[0].autoSendAfterAppointment),
        }
      : {
          businessName: defaultBusinessName,
          googleReviewUrl: '',
          delayHours: 2,
          city: 'São Paulo',
          autoAiReply: true,
        };

    const fbRes = await query(
      `SELECT id, organization_id AS "orgId", customer_name AS "customerName",
              customer_phone AS "customerPhone", rating, comment, status,
              ai_reply AS "aiReply",
              to_char(created_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') AS "createdAt"
       FROM public.reputacao_feedbacks
       WHERE organization_id = $1::uuid
       ORDER BY created_at DESC
       LIMIT 50;`,
      [org.organizationId]
    );

    return NextResponse.json({ success: true, config, feedbacks: fbRes.rows });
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
           organization_id, business_name, google_review_url, auto_send_after_appointment, min_rating_for_google, updated_at
         ) VALUES ($1::uuid, $2, $3, $4, $5, NOW())
         ON CONFLICT (organization_id) DO UPDATE SET
           business_name = EXCLUDED.business_name,
           google_review_url = EXCLUDED.google_review_url,
           auto_send_after_appointment = EXCLUDED.auto_send_after_appointment,
           min_rating_for_google = EXCLUDED.min_rating_for_google,
           updated_at = NOW()
         RETURNING organization_id AS "orgId", business_name AS "businessName",
                   google_review_url AS "googleReviewUrl",
                   auto_send_after_appointment AS "autoSendAfterAppointment",
                   min_rating_for_google AS "minRatingForGoogle";`,
        [
          org.organizationId,
          String(body.businessName || 'Minha Empresa').slice(0, 255),
          String(body.googleReviewUrl || ''),
          body.autoSendAfterAppointment !== false,
          Number(body.minRatingForGoogle || 4),
        ]
      );
      return NextResponse.json({ success: true, config: saved.rows[0] });
    }

    if (body?.action === 'add_feedback') {
      const inserted = await query(
        `INSERT INTO public.reputacao_feedbacks (
           organization_id, customer_name, customer_phone, rating, comment, status
         ) VALUES ($1::uuid, $2, $3, $4, $5, $6)
         RETURNING id, organization_id AS "orgId", customer_name AS "customerName",
                   customer_phone AS "customerPhone", rating, comment, status,
                   ai_reply AS "aiReply",
                   to_char(created_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') AS "createdAt";`,
        [
          org.organizationId,
          String(body.customerName || 'Cliente').slice(0, 255),
          String(body.customerPhone || '').slice(0, 50),
          Math.min(5, Math.max(1, Number(body.rating || 5))),
          String(body.comment || ''),
          String(body.status || 'enviado').slice(0, 30),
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
