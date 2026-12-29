import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { optionalEnv } from '@/lib/env';
import { assertSessionAndOrganization, authErrorResponse, extractOrgIdFromBody } from '@/lib/authz';
import { assertPlanEntitlement } from '@/lib/plan-entitlements';
import { computeSha256, readGedFileFromVolume } from '@/lib/ged-storage';
import { sendTenantWhatsAppText } from '@/lib/evolution';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { org } = await assertSessionAndOrganization(req, extractOrgIdFromBody(body));
    await assertPlanEntitlement(org.organizationId, 'ged');

    const documentId = String(body?.documentId || '').trim();
    const signerName = String(body?.signerName || '').trim();
    const signerPhone = String(body?.signerPhone || '').replace(/\D/g, '');
    const signerEmail = String(body?.signerEmail || '').trim().toLowerCase();

    if (!documentId || !signerName || signerPhone.length < 10) {
      return NextResponse.json(
        { error: 'Documento, nome completo e WhatsApp do signatário são obrigatórios.' },
        { status: 400 }
      );
    }

    const docRes = await query(
      `SELECT d.id, d.title, d.file_name, d.sha256_hash, d.storage_path, d.content_base64, o.name AS org_name
       FROM public.ged_documents d
       JOIN public.organizations o ON o.id = d.organization_id
       WHERE d.id = $1::uuid AND d.organization_id = $2::uuid
       LIMIT 1;`,
      [documentId, org.organizationId]
    );
    const doc = docRes.rows[0];
    if (!doc) {
      return NextResponse.json({ error: 'Documento não encontrado neste workspace.' }, { status: 404 });
    }

    let documentSha256 = doc.sha256_hash ? String(doc.sha256_hash) : '';
    if (!documentSha256) {
      const buf = await readGedFileFromVolume({
        storagePath: doc.storage_path,
        contentBase64: doc.content_base64,
      });
      documentSha256 = buf
        ? computeSha256(buf)
        : crypto.createHash('sha256').update(`${doc.id}:${doc.title}`).digest('hex');
    }

    const token = crypto.randomBytes(24).toString('base64url');
    await query(
      `INSERT INTO public.ged_signature_requests (
         organization_id, document_id, signer_name, signer_phone, signer_email,
         token, status, document_sha256
       ) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, 'pending', $7);`,
      [
        org.organizationId,
        documentId,
        signerName.slice(0, 255),
        signerPhone.slice(0, 50),
        signerEmail || null,
        token,
        documentSha256,
      ]
    );

    const appBase = (optionalEnv('APP_URL_BASE') || 'https://hub.agillex.com.br').replace(/\/+$/, '');
    const signUrl = `${appBase}/assinar/${token}`;

    const message = `✍️ *Assinatura Eletrônica Solicitada — ${doc.org_name}*

Olá, *${signerName}*! O documento *${doc.title}* (${doc.file_name}) está pronto para conferência e assinatura digital.

🔐 Integridade SHA-256: \`${documentSha256.slice(0, 16)}...\`

👉 Acesse o link seguro para ler e assinar em 1 clique:
${signUrl}`;

    const delivered = await sendTenantWhatsAppText(org.organizationId, signerPhone, message);

    return NextResponse.json({
      success: true,
      token,
      signUrl,
      delivered,
    });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') return authErrorResponse(error);
    if ((error as { statusCode?: number })?.statusCode) {
      return NextResponse.json(
        { error: (error as Error).message },
        { status: (error as { statusCode: number }).statusCode }
      );
    }
    console.error('[GED Sign POST]', error);
    return NextResponse.json({ error: 'Erro ao gerar solicitação de assinatura.' }, { status: 500 });
  }
}
