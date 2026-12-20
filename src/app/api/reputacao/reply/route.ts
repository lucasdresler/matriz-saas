import { NextRequest, NextResponse } from 'next/server';
import { agillexReputacaoService } from '@/lib/reputacao';
import {
  assertSessionAndOrganization,
  authErrorResponse,
  extractOrgIdFromBody,
} from '@/lib/authz';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    await assertSessionAndOrganization(request, extractOrgIdFromBody(body));

    const { authorName, rating, comment, serviceName } = body;

    if (typeof authorName !== 'string' || !authorName.trim()) {
      return NextResponse.json({ error: 'Nome do autor é obrigatório' }, { status: 400 });
    }

    const normalizedRating =
      typeof rating === 'number' && Number.isFinite(rating)
        ? Math.min(5, Math.max(1, Math.round(rating)))
        : 5;

    const aiReply = agillexReputacaoService.generateAiReviewReply({
      authorName: authorName.trim(),
      rating: normalizedRating,
      comment: typeof comment === 'string' ? comment : undefined,
      serviceName: typeof serviceName === 'string' ? serviceName : undefined,
    });

    return NextResponse.json({
      success: true,
      reply: aiReply,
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
