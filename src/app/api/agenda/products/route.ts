import { NextRequest, NextResponse } from 'next/server';
import { query, withTransaction } from '@/lib/db';
import { ensureAgendaTables } from '@/lib/agenda-db';
import {
  assertSessionAndOrganization,
  authErrorResponse,
  extractOrgIdFromBody,
  extractOrgIdFromQuery,
} from '@/lib/authz';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { org } = await assertSessionAndOrganization(req, extractOrgIdFromBody(body));
    await ensureAgendaTables();
    const { action = 'save_product' } = body;

    const orgId = org.organizationId;

    if (action === 'record_sale') {
      const {
        clientName,
        productId,
        productName,
        quantity = 1,
        unitPrice,
        professionalId,
        paymentMethod = 'pix',
        notes = '',
      } = body;

      const qty = parseInt(String(quantity), 10);
      const price = parseFloat(String(unitPrice));

      if (!Number.isFinite(qty) || qty < 1 || qty > 10000) {
        return NextResponse.json({ error: 'Quantidade da venda deve ser um número positivo' }, { status: 400 });
      }
      if (!Number.isFinite(price) || price < 0) {
        return NextResponse.json({ error: 'Preço unitário inválido' }, { status: 400 });
      }

      const validProductId =
        typeof productId === 'string' && UUID_REGEX.test(productId) ? productId : null;
      const validProfessionalId =
        typeof professionalId === 'string' && UUID_REGEX.test(professionalId) ? professionalId : null;

      const total = qty * price;
      const cleanClient = typeof clientName === 'string' && clientName.trim() ? clientName.trim() : 'Cliente Balcão';
      const cleanMethod = typeof paymentMethod === 'string' && paymentMethod.trim() ? paymentMethod.trim().slice(0, 50) : 'pix';
      const cleanNotes = typeof notes === 'string' ? notes.trim() : '';

      const txResult = await withTransaction(async (client) => {
        let resolvedProductName = typeof productName === 'string' && productName.trim() ? productName.trim() : 'Produto Diverso';

        if (validProductId) {
          const prodCheck = await client.query(
            'SELECT id, name FROM products WHERE id = $1 AND organization_id = $2 LIMIT 1;',
            [validProductId, orgId]
          );
          if (prodCheck.rows.length === 0) {
            return { error: 'Produto não encontrado neste workspace', status: 404 as const };
          }
          resolvedProductName = prodCheck.rows[0].name || resolvedProductName;
        }

        let commissionAmount = 0;
        if (validProfessionalId) {
          const profRes = await client.query(
            'SELECT product_commission_pct FROM professionals WHERE id = $1 AND organization_id = $2 LIMIT 1;',
            [validProfessionalId, orgId]
          );
          if (profRes.rows.length === 0) {
            return { error: 'Profissional não encontrado neste workspace', status: 404 as const };
          }
          const pct = parseFloat(profRes.rows[0]?.product_commission_pct) || 0;
          commissionAmount = (total * pct) / 100;

          if (commissionAmount > 0) {
            await client.query(
              `INSERT INTO commissions (
                 organization_id, professional_id, type, description,
                 base_amount, commission_pct, commission_amount, status
               ) VALUES ($1, $2, 'produto', $3, $4, $5, $6, 'pendente');`,
              [
                orgId,
                validProfessionalId,
                `Venda: ${resolvedProductName} (${qty} un)`,
                total,
                pct,
                commissionAmount,
              ]
            );
          }
        }

        const saleRes = await client.query(
          `INSERT INTO product_sales (
             organization_id, client_name, professional_id, product_id,
             product_name, quantity, unit_price, total_amount, commission_amount,
             payment_method, notes
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           RETURNING id;`,
          [
            orgId,
            cleanClient,
            validProfessionalId,
            validProductId,
            resolvedProductName,
            qty,
            price,
            total,
            commissionAmount,
            cleanMethod,
            cleanNotes,
          ]
        );

        if (validProductId) {
          await client.query(
            'UPDATE products SET stock_quantity = GREATEST(0, stock_quantity - $1) WHERE id = $2 AND organization_id = $3;',
            [qty, validProductId, orgId]
          );
        }

        return { saleId: saleRes.rows[0]?.id };
      });

      if ('error' in txResult) {
        return NextResponse.json({ error: txResult.error }, { status: txResult.status });
      }

      return NextResponse.json({ success: true, saleId: txResult.saleId });
    }

    // Salvar Produto (Criar / Editar)
    const {
      id,
      name,
      category = 'Geral',
      price,
      costPrice = 0,
      stockQuantity = 0,
      minStockAlert = 5,
      commissionPct = 0,
    } = body;

    if (typeof name !== 'string' || !name.trim()) {
      return NextResponse.json({ error: 'O nome do produto é obrigatório' }, { status: 400 });
    }

    const numPrice = parseFloat(String(price)) || 0;
    const numCost = parseFloat(String(costPrice)) || 0;
    const numStock = parseInt(String(stockQuantity), 10) || 0;
    const numAlert = parseInt(String(minStockAlert), 10) || 5;
    const numComm = parseFloat(String(commissionPct)) || 0;

    if (
      !Number.isFinite(numPrice) || numPrice < 0 ||
      !Number.isFinite(numCost) || numCost < 0 ||
      !Number.isFinite(numStock) || numStock < 0 ||
      !Number.isFinite(numAlert) || numAlert < 0 ||
      !Number.isFinite(numComm) || numComm < 0 || numComm > 100
    ) {
      return NextResponse.json({ error: 'Valores numéricos inválidos para o produto' }, { status: 400 });
    }

    const cleanCategory = typeof category === 'string' && category.trim() ? category.trim() : 'Geral';

    let prodId = id;
    if (typeof id === 'string' && UUID_REGEX.test(id)) {
      const updRes = await query(
        `UPDATE products
         SET name = $1, category = $2, price = $3, cost_price = $4,
             stock_quantity = $5, min_stock_alert = $6, commission_pct = $7
         WHERE id = $8 AND organization_id = $9
         RETURNING id;`,
        [name.trim(), cleanCategory, numPrice, numCost, numStock, numAlert, numComm, id, orgId]
      );
      if (updRes.rows.length === 0) {
        return NextResponse.json({ error: 'Produto não encontrado neste workspace' }, { status: 404 });
      }
      prodId = updRes.rows[0].id;
    } else {
      const insRes = await query(
        `INSERT INTO products (
           organization_id, name, category, price, cost_price,
           stock_quantity, min_stock_alert, commission_pct, is_active
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true)
         RETURNING id;`,
        [orgId, name.trim(), cleanCategory, numPrice, numCost, numStock, numAlert, numComm]
      );
      prodId = insRes.rows[0]?.id;
    }

    return NextResponse.json({ success: true, productId: prodId });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[Agenda Products API] Erro:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro interno' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const { org } = await assertSessionAndOrganization(req, extractOrgIdFromQuery(url));
    await ensureAgendaTables();
    const id = url.searchParams.get('id');
    if (!id || !UUID_REGEX.test(id)) {
      return NextResponse.json({ error: 'ID do produto inválido ou obrigatório' }, { status: 400 });
    }

    const orgId = org.organizationId;

    const delRes = await query(
      'UPDATE products SET is_active = false WHERE id = $1::uuid AND organization_id = $2 RETURNING id;',
      [id, orgId]
    );
    if (delRes.rows.length === 0) {
      return NextResponse.json({ error: 'Produto não encontrado neste workspace' }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[Agenda Products DELETE] Erro:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro interno' },
      { status: 500 }
    );
  }
}
