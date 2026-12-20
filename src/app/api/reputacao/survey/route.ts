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

    const { customerName, customerPhone, serviceName } = body;

    if (typeof customerPhone !== 'string' || customerPhone.replace(/\D/g, '').length < 8) {
      return NextResponse.json({ error: 'WhatsApp válido do cliente é obrigatório' }, { status: 400 });
    }

    const result = await agillexReputacaoService.sendSurvey({
      customerName: typeof customerName === 'string' && customerName.trim() ? customerName.trim() : 'Cliente',
      customerPhone,
      serviceName: typeof serviceName === 'string' && serviceName.trim() ? serviceName.trim() : 'Atendimento',
    });

    return NextResponse.json({
      success: true,
      delivered: result.success,
      message: result.message,
      feedback: result.success
        ? 'Pesquisa de satisfação disparada no WhatsApp com sucesso!'
        : 'Pesquisa registrada e simulada com sucesso no sistema.',
    });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[API Reputacao Survey] Erro:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro interno' },
      { status: 500 }
    );
  }
}
