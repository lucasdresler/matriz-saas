import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  if (!token || token.length < 12) {
    return NextResponse.json({ error: 'Link de avaliação inválido.' }, { status: 400 });
  }

  const res = await query(
    `SELECT rf.id, rf.customer_name AS "customerName", rf.service_name AS "serviceName",
            rf.status, rf.rating, rf.google_review_clicked AS "googleReviewClicked",
            COALESCE(rc.business_name, o.name) AS "businessName",
            COALESCE(rc.google_review_url, '') AS "googleReviewUrl",
            COALESCE(rc.min_rating_for_google, 4) AS "minRatingForGoogle"
     FROM public.reputacao_feedbacks rf
     JOIN public.organizations o ON o.id = rf.organization_id
     LEFT JOIN public.reputacao_configs rc ON rc.organization_id = rf.organization_id
     WHERE rf.survey_token = $1
     LIMIT 1;`,
    [token]
  );

  if (!res.rows[0]) {
    return NextResponse.json({ error: 'Pesquisa não encontrada ou expirada.' }, { status: 404 });
  }

  return NextResponse.json({ success: true, survey: res.rows[0] });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  if (!token || token.length < 12) {
    return NextResponse.json({ error: 'Link de avaliação inválido.' }, { status: 400 });
  }

  const body = await req.json().catch(() => null);
  const rating = Math.min(5, Math.max(1, Math.round(Number(body?.rating || 0))));
  const comment = typeof body?.comment === 'string' ? body.comment.trim().slice(0, 2000) : '';

  if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
    return NextResponse.json({ error: 'Escolha uma nota de 1 a 5 estrelas.' }, { status: 400 });
  }

  const res = await query(
    `SELECT rf.id, rf.organization_id, COALESCE(rc.google_review_url, '') AS google_review_url,
            COALESCE(rc.min_rating_for_google, 4) AS min_rating_for_google
     FROM public.reputacao_feedbacks rf
     LEFT JOIN public.reputacao_configs rc ON rc.organization_id = rf.organization_id
     WHERE rf.survey_token = $1
     LIMIT 1;`,
    [token]
  );

  const row = res.rows[0];
  if (!row) {
    return NextResponse.json({ error: 'Pesquisa não encontrada.' }, { status: 404 });
  }

  const isPromoter = rating >= Number(row.min_rating_for_google || 4);
  const status = isPromoter && row.google_review_url ? 'publicado' : 'recebido';

  await query(
    `UPDATE public.reputacao_feedbacks
     SET rating = $1,
         comment = $2,
         status = $3,
         google_review_clicked = $4
     WHERE id = $5::uuid;`,
    [rating, comment, status, isPromoter && Boolean(row.google_review_url), row.id]
  );

  return NextResponse.json({
    success: true,
    isPromoter,
    googleReviewUrl: isPromoter && row.google_review_url ? row.google_review_url : null,
  });
}
