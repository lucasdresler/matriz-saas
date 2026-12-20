import { NextRequest, NextResponse } from 'next/server';
import { query, withTransaction } from '@/lib/db';
import { ensureAgendaTables } from '@/lib/agenda-db';
import {
  assertSession,
  assertOrganization,
  authErrorResponse,
  extractOrgIdFromBody,
} from '@/lib/authz';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

/**
 * Rota de débitos (fiado) da Agenda.
 *
 * Segurança multi-tenant (P4 da revisão técnica):
 * - Exige sessão de usuário autenticado (401 sem sessão).
 * - A organização é sempre resolvida/validada a partir da sessão (organization_members).
 * - Pagamento de débito usa transação com bloqueio `FOR UPDATE` contra race condition.
 */
export async function POST(req: NextRequest) {
  try {
    await ensureAgendaTables();

    const body = await req.json();
    const session = await assertSession(req);
    const org = await assertOrganization(session.userId, extractOrgIdFromBody(body));
    const orgId = org.organizationId;

    const { action = 'create_debt' } = body;

    if (action === 'pay_debt') {
      const { debtId, amount, paymentMethod = 'pix', notes = '' } = body;
      const numAmount = parseFloat(String(amount)) || 0;

      if (!isUuid(debtId) || !Number.isFinite(numAmount) || numAmount <= 0) {
        return NextResponse.json(
          { error: 'ID do débito e valor válido são obrigatórios' },
          { status: 400 }
        );
      }

      const cleanMethod = typeof paymentMethod === 'string' && paymentMethod.trim()
        ? paymentMethod.trim().slice(0, 50)
        : 'pix';
      const cleanNotes = typeof notes === 'string' ? notes.trim() : '';

      const payResult = await withTransaction(async (client) => {
        const debtRes = await client.query(
          `SELECT total_amount, paid_amount FROM debt_records
           WHERE id = $1 AND organization_id = $2
           FOR UPDATE;`,
          [debtId, orgId]
        );
        if (debtRes.rows.length === 0) {
          return { notFound: true as const };
        }

        const total = parseFloat(debtRes.rows[0].total_amount) || 0;
        const currentPaid = parseFloat(debtRes.rows[0].paid_amount) || 0;
        const newPaid = currentPaid + numAmount;
        const newStatus = newPaid >= total ? 'quitado' : 'parcial';

        await client.query(
          `INSERT INTO debt_payments (debt_id, amount, payment_method, notes)
           VALUES ($1, $2, $3, $4);`,
          [debtId, numAmount, cleanMethod, cleanNotes]
        );

        await client.query(
          `UPDATE debt_records
           SET paid_amount = $1, status = $2
           WHERE id = $3 AND organization_id = $4;`,
          [newPaid, newStatus, debtId, orgId]
        );

        return { notFound: false as const };
      });

      if (payResult.notFound) {
        return NextResponse.json(
          { error: 'Débito não encontrado ou não pertence à organização.' },
          { status: 404 }
        );
      }

      return NextResponse.json({ success: true });
    }

    // Criar novo registro de fiado
    const { clientName, clientPhone = '', description, totalAmount } = body;

    if (
      typeof clientName !== 'string' ||
      !clientName.trim() ||
      typeof description !== 'string' ||
      !description.trim()
    ) {
      return NextResponse.json(
        { error: 'Nome do cliente e descrição são obrigatórios' },
        { status: 400 }
      );
    }

    const numTotal = parseFloat(String(totalAmount)) || 0;
    if (!Number.isFinite(numTotal) || numTotal <= 0) {
      return NextResponse.json(
        { error: 'O valor total do débito deve ser maior que zero' },
        { status: 400 }
      );
    }

    const insRes = await query(
      `INSERT INTO debt_records (
         organization_id, client_name, client_phone, description, total_amount, paid_amount, status
       ) VALUES ($1, $2, $3, $4, $5, 0.00, 'aberto')
       RETURNING id;`,
      [orgId, clientName.trim(), String(clientPhone || '').trim(), description.trim(), numTotal]
    );

    return NextResponse.json({ success: true, debtId: insRes.rows[0]?.id });
  } catch (error: any) {
    if (error?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[Agenda Debts API] Erro:', error);
    return NextResponse.json({ error: error?.message || 'Erro interno' }, { status: 500 });
  }
}
