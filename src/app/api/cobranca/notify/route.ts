import { NextRequest, NextResponse } from 'next/server';
import { agillexCobrancaService } from '@/lib/cobranca';
import {
  assertSessionAndOrganization,
  authErrorResponse,
  extractOrgIdFromBody,
} from '@/lib/authz';

const ALLOWED_STAGES = new Set(['preventivo', 'vencimento', 'recuperacao', 'confirmado']);

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    await assertSessionAndOrganization(request, extractOrgIdFromBody(body));

    const { customerName, customerPhone, value, dueDate, description, stage, pixCopiaECola } = body;

    if (typeof customerPhone !== 'string' || customerPhone.replace(/\D/g, '').length < 8) {
      return NextResponse.json({ error: 'Telefone do WhatsApp válido é obrigatório' }, { status: 400 });
    }

    const parsedValue =
      typeof value === 'number'
        ? value
        : parseFloat(String(value ?? '').replace(',', '.')) || 0;
    if (!Number.isFinite(parsedValue) || parsedValue < 0) {
      return NextResponse.json({ error: 'Valor inválido' }, { status: 400 });
    }

    const safeStage = typeof stage === 'string' && ALLOWED_STAGES.has(stage) ? stage : 'preventivo';

    const result = await agillexCobrancaService.processNotification({
      customerName: typeof customerName === 'string' && customerName.trim() ? customerName.trim() : 'Cliente',
      customerPhone,
      paymentId: `sim_${Date.now()}`,
      value: parsedValue,
      dueDate: typeof dueDate === 'string' && dueDate ? dueDate : new Date().toISOString().split('T')[0],
      description: typeof description === 'string' && description.trim() ? description.trim() : 'Assinatura AllLogic',
      stage: safeStage as 'preventivo' | 'vencimento' | 'recuperacao' | 'confirmado',
      pixCopiaECola:
        typeof pixCopiaECola === 'string' && pixCopiaECola
          ? pixCopiaECola
          : `00020101021226840014br.gov.bcb.pix2562alllogic-pix-${Date.now()}5204000053039865802BR5920AllLogic Online6009Sao Paulo62070503***6304ABCD`,
    });

    return NextResponse.json({
      success: true,
      delivered: result.success,
      message: result.message,
      feedback: result.success
        ? 'Mensagem disparada com sucesso via WhatsApp!'
        : 'Notificação simulada e registrada com sucesso no sistema.',
    });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[API Cobranca Notify] Erro:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro interno' },
      { status: 500 }
    );
  }
}
