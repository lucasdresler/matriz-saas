import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { query, withTransaction } from '@/lib/db';

const MAX_TIMESTAMP_DRIFT_SECONDS = 300;
const PROTOCOL_REGEX = /^ALP-\d{8}-[A-F0-9]{8}$/;

function verifyWebhookSignature(rawBody: string, timestamp: string, signatureHex: string, secret: string): boolean {
  if (!secret || !/^\d+$/.test(timestamp) || !/^[a-f0-9]{64}$/i.test(signatureHex)) {
    return false;
  }
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || Math.abs(Math.floor(Date.now() / 1000) - tsNum) > MAX_TIMESTAMP_DRIFT_SECONDS) {
    return false;
  }
  const expectedHex = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  const sigBuf = Buffer.from(signatureHex.toLowerCase(), 'hex');
  const expBuf = Buffer.from(expectedHex, 'hex');
  if (sigBuf.length !== expBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.ALLLOGIC_PARTNERS_WEBHOOK_SECRET?.trim() || '';
    const rawBody = await req.text();
    const timestamp = req.headers.get('x-alllogic-timestamp') || '';
    const signature = req.headers.get('x-alllogic-signature') || '';

    if (!verifyWebhookSignature(rawBody, timestamp, signature, secret)) {
      return NextResponse.json({ ok: false, error: 'Autenticação inválida.' }, { status: 401 });
    }

    let body: Record<string, unknown>;
    try {
      body = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ ok: false, error: 'JSON inválido.' }, { status: 400 });
    }

    const protocol = String(body.protocol ?? '').trim().toUpperCase();
    const companyName = String(body.companyName ?? '').trim();
    const contactName = String(body.contactName ?? '').trim();
    const email = String(body.email ?? '').trim();
    const phone = String(body.phone ?? '').trim();
    const productInterest = String(body.productInterest ?? '').trim();
    const affiliateCode = String(body.affiliateCode ?? '').trim().toUpperCase();
    const affiliateName = String(body.affiliateName ?? '').trim();
    const affiliateEmail = String(body.affiliateEmail ?? '').trim();
    const businessActivity = String(body.businessActivity ?? '').trim();
    const protectedUntil = String(body.protectedUntil ?? '').trim();

    if (!PROTOCOL_REGEX.test(protocol) || (!companyName && !contactName) || !phone) {
      return NextResponse.json(
        { ok: false, error: 'protocol, nome/contato e telefone são obrigatórios.' },
        { status: 422 }
      );
    }

    const orgRes = await query(
      `SELECT id FROM public.organizations
       ORDER BY CASE WHEN slug = 'alllogic' THEN 0 ELSE 1 END, name
       LIMIT 1;`
    );
    const orgId = orgRes.rows[0]?.id as string | undefined;
    if (!orgId) {
      return NextResponse.json({ ok: false, error: 'Organização AllLogic não encontrada.' }, { status: 404 });
    }

    const existing = await query(
      `SELECT id FROM public.leads
       WHERE organization_id = $1 AND $2 = ANY(tags)
       LIMIT 1;`,
      [orgId, protocol]
    );
    if (existing.rows[0]?.id) {
      return NextResponse.json({ ok: true, leadId: existing.rows[0].id, duplicate: true });
    }

    const displayName =
      companyName && contactName && companyName.toLowerCase() !== contactName.toLowerCase()
        ? `${companyName} (${contactName})`
        : companyName || contactName;

    const tags = ['AllLogic Partners', 'Indicação Manual', protocol];
    if (affiliateCode) {
      tags.push(`Afiliado ${affiliateCode}`);
    }

    const affiliateRef = affiliateName
      ? `${affiliateName}${affiliateCode ? ` (${affiliateCode})` : ''}${affiliateEmail ? ` - ${affiliateEmail}` : ''}`
      : affiliateCode || 'Não informado';

    const detailLines = [
      `Indicação manual aprovada — Protocolo ${protocol}`,
      `Empresa/Nome: ${companyName || contactName}`,
      `Contato: ${contactName || companyName}`,
      `Telefone: ${phone}`,
      email ? `E-mail: ${email}` : null,
      productInterest ? `Produto de interesse: ${productInterest}` : null,
      businessActivity ? `Ramo de atividade: ${businessActivity}` : null,
      `Indicado por: ${affiliateRef}`,
      protectedUntil ? `Proteção até: ${protectedUntil}` : null,
    ].filter(Boolean);

    const summaryText = detailLines.join(' | ');
    const timelineMessage = detailLines.join('\n');

    const leadId = await withTransaction(async (client) => {
      const inserted = await client.query(
        `INSERT INTO public.leads (
           organization_id, name, phone, whatsapp, email, status, tags,
           service_interest, last_message, last_message_at, unread_count,
           estimated_value, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, 'novo', $6,
           $7, $8, NOW(), 1,
           0.00, NOW(), NOW()
         )
         RETURNING id;`,
        [
          orgId,
          displayName.slice(0, 255),
          phone.slice(0, 50),
          phone.slice(0, 50),
          email ? email.slice(0, 255) : null,
          tags,
          productInterest,
          summaryText,
        ]
      );
      const createdLeadId = String(inserted.rows[0].id);

      await client.query(
        `INSERT INTO public.chat_messages (
           organization_id, lead_id, sender, content, message_type, status, created_at
         ) VALUES ($1, $2::uuid, 'human', $3, 'text', 'delivered', NOW());`,
        [orgId, createdLeadId, timelineMessage]
      );

      return createdLeadId;
    });

    return NextResponse.json({ ok: true, leadId, duplicate: false });
  } catch (error: unknown) {
    console.error('[Partners Manual Lead API] Erro ao sincronizar indicação:', error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Erro interno ao sincronizar indicação.' },
      { status: 500 }
    );
  }
}
