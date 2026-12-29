import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { agillexReputacaoService } from '@/lib/reputacao';
import { generateReviewReplyWithGemini } from '@/lib/gemini';
import {
  assertSessionAndOrganization,
  authErrorResponse,
  extractOrgIdFromBody,
} from '@/lib/authz';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { org } = await assertSessionAndOrganization(request, extractOrgIdFromBody(body));

    const { authorName, rating, comment, serviceName, feedbackId } = body;

    if (typeof authorName !== 'string' || !authorName.trim()) {
      return NextResponse.json({ error: 'Nome do autor é obrigatório' }, { status: 400 });
    }

    const normalizedRating =
      typeof rating === 'number' && Number.isFinite(rating)
        ? Math.min(5, Math.max(1, Math.round(rating)))
        : 5;

    const cfgRes = await query(
      `SELECT business_name, city FROM public.reputacao_configs WHERE organization_id = $1::uuid LIMIT 1;`,
      [org.organizationId]
    ).catch(() => ({ rows: [] as Array<{ business_name?: string; city?: string }> }));

    const businessName = cfgRes.rows[0]?.business_name || 'Nossa Empresa';
    const city = cfgRes.rows[0]?.city || 'São Paulo e Região';

    let aiReply = await generateReviewReplyWithGemini({
      businessName,
      city,
      authorName: authorName.trim(),
      rating: normalizedRating,
      comment: typeof comment === 'string' ? comment : undefined,
      serviceName: typeof serviceName === 'string' ? serviceName : undefined,
    }).catch(() => null);

    let generatedBy: 'gemini' | 'template' = 'gemini';
    if (!aiReply) {
      generatedBy = 'template';
      agillexReputacaoService.updateConfig({ businessName, city });
      aiReply = agillexReputacaoService.generateAiReviewReply({
        authorName: authorName.trim(),
        rating: normalizedRating,
        comment: typeof comment === 'string' ? comment : undefined,
        serviceName: typeof serviceName === 'string' ? serviceName : undefined,
      });
    }

    if (typeof feedbackId === 'string' && feedbackId.trim()) {
      await query(
        `UPDATE public.reputacao_feedbacks
         SET ai_reply = $1, status = 'respondido', replied_at = NOW()
         WHERE id = $2::uuid AND organization_id = $3::uuid;`,
        [aiReply, feedbackId.trim(), org.organizationId]
      ).catch(() => {});
    }

    return NextResponse.json({
      success: true,
      reply: aiReply,
      generatedBy,
    });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[API Reputacao Reply] Erro:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro interno' },
      { status: 500 }
    );
  }
}
