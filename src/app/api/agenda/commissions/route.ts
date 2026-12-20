import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { ensureAgendaTables } from '@/lib/agenda-db';
import {
  assertSessionAndOrganization,
  authErrorResponse,
  extractOrgIdFromBody,
} from '@/lib/authz';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { org } = await assertSessionAndOrganization(req, extractOrgIdFromBody(body));
    await ensureAgendaTables();
    const { action = 'mark_paid', commissionId, professionalId } = body;

    const orgId = org.organizationId;

    if (action === 'mark_paid') {
      if (commissionId) {
        if (typeof commissionId !== 'string' || !UUID_REGEX.test(commissionId)) {
          return NextResponse.json({ error: 'ID da comissão inválido' }, { status: 400 });
        }
        const upd = await query(
          "UPDATE commissions SET status = 'pago', paid_at = NOW() WHERE id = $1 AND organization_id = $2 RETURNING id;",
          [commissionId, orgId]
        );
        if (upd.rows.length === 0) {
          return NextResponse.json({ error: 'Comissão não encontrada neste workspace' }, { status: 404 });
        }
      } else if (professionalId) {
        if (typeof professionalId !== 'string' || !UUID_REGEX.test(professionalId)) {
          return NextResponse.json({ error: 'ID do profissional inválido' }, { status: 400 });
        }
        await query(
          "UPDATE commissions SET status = 'pago', paid_at = NOW() WHERE professional_id = $1 AND organization_id = $2 AND status = 'pendente';",
          [professionalId, orgId]
        );
      } else {
        return NextResponse.json({ error: 'commissionId ou professionalId é obrigatório' }, { status: 400 });
      }
      return NextResponse.json({ success: true });
    }

    // Lançamento manual de comissão
    const {
      description,
      baseAmount = 0,
      commissionPct = 0,
      commissionAmount,
      type = 'servico',
    } = body;

    if (typeof professionalId !== 'string' || !UUID_REGEX.test(professionalId)) {
      return NextResponse.json({ error: 'ID do profissional válido é obrigatório' }, { status: 400 });
    }
    if (typeof description !== 'string' || !description.trim()) {
      return NextResponse.json({ error: 'Descrição da comissão é obrigatória' }, { status: 400 });
    }

    // Garantir que o profissional pertence à organização ativa
    const profRes = await query(
      'SELECT id FROM professionals WHERE id = $1 AND organization_id = $2 LIMIT 1;',
      [professionalId, orgId]
    );
    if (profRes.rows.length === 0) {
      return NextResponse.json({ error: 'Profissional não encontrado neste workspace' }, { status: 404 });
    }

    const base = parseFloat(String(baseAmount)) || 0;
    const pct = parseFloat(String(commissionPct)) || 0;
    const totalComm = commissionAmount !== undefined && commissionAmount !== null
      ? parseFloat(String(commissionAmount)) || 0
      : (base * pct) / 100;

    if (base < 0 || pct < 0 || totalComm < 0) {
      return NextResponse.json({ error: 'Valores da comissão não podem ser negativos' }, { status: 400 });
    }

    const safeType = type === 'produto' ? 'produto' : 'servico';

    await query(
      `INSERT INTO commissions (
         organization_id, professional_id, type, description,
         base_amount, commission_pct, commission_amount, status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pendente');`,
      [orgId, professionalId, safeType, description.trim(), base, pct, totalComm]
    );

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[Agenda Commissions API] Erro:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro interno' },
      { status: 500 }
    );
  }
}
