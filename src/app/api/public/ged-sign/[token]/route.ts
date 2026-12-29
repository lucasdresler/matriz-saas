import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { readGedFileFromVolume } from '@/lib/ged-storage';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  if (!token || token.length < 16) {
    return NextResponse.json({ error: 'Token de assinatura inválido.' }, { status: 400 });
  }

  const res = await query(
    `SELECT sr.id, sr.signer_name AS "signerName", sr.signer_email AS "signerEmail",
            sr.signer_cpf_cnpj AS "signerCpfCnpj", sr.status, sr.document_sha256 AS "documentSha256",
            sr.signature_hash AS "signatureHash", sr.signed_at AS "signedAt", sr.expires_at AS "expiresAt",
            d.title AS "documentTitle", d.file_name AS "fileName", d.file_size AS "fileSize",
            d.mime_type AS "mimeType", d.storage_path AS "storagePath", d.content_base64 AS "contentBase64",
            o.name AS "organizationName"
     FROM public.ged_signature_requests sr
     JOIN public.ged_documents d ON d.id = sr.document_id
     JOIN public.organizations o ON o.id = sr.organization_id
     WHERE sr.token = $1
     LIMIT 1;`,
    [token]
  );

  const row = res.rows[0];
  if (!row) {
    return NextResponse.json({ error: 'Solicitação de assinatura não encontrada.' }, { status: 404 });
  }

  if (req.nextUrl.searchParams.get('download') === '1') {
    const buffer = await readGedFileFromVolume({
      storagePath: row.storagePath,
      contentBase64: row.contentBase64,
    });
    if (!buffer) {
      return NextResponse.json({ error: 'Arquivo não encontrado.' }, { status: 404 });
    }
    const safeFileName = String(row.fileName || 'documento').replace(/["\r\n]/g, '');
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': row.mimeType || 'application/octet-stream',
        'Content-Disposition': `inline; filename="${safeFileName}"`,
      },
    });
  }

  return NextResponse.json({
    success: true,
    request: {
      signerName: row.signerName,
      signerEmail: row.signerEmail,
      signerCpfCnpj: row.signerCpfCnpj,
      status: row.status,
      documentSha256: row.documentSha256,
      signatureHash: row.signatureHash,
      signedAt: row.signedAt,
      expiresAt: row.expiresAt,
      documentTitle: row.documentTitle,
      fileName: row.fileName,
      fileSize: row.fileSize,
      organizationName: row.organizationName,
    },
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  if (!token || token.length < 16) {
    return NextResponse.json({ error: 'Token inválido.' }, { status: 400 });
  }

  const body = await req.json().catch(() => null);
  const signerName = String(body?.signerName || '').trim();
  const signerCpfCnpj = String(body?.signerCpfCnpj || '').replace(/\D/g, '');
  const accepted = body?.accepted === true;

  if (!signerName || signerCpfCnpj.length < 11 || !accepted) {
    return NextResponse.json(
      { error: 'Nome completo, CPF/CNPJ válido e aceite dos termos são obrigatórios.' },
      { status: 400 }
    );
  }

  const res = await query(
    `SELECT id, status, document_sha256, expires_at
     FROM public.ged_signature_requests
     WHERE token = $1
     LIMIT 1;`,
    [token]
  );

  const row = res.rows[0];
  if (!row) {
    return NextResponse.json({ error: 'Solicitação não encontrada.' }, { status: 404 });
  }
  if (row.status === 'signed') {
    return NextResponse.json({ error: 'Este documento já foi assinado.' }, { status: 400 });
  }
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
    return NextResponse.json({ error: 'Link de assinatura expirado.' }, { status: 410 });
  }

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || '0.0.0.0';
  const userAgent = req.headers.get('user-agent') || 'unknown';
  const signedAtIso = new Date().toISOString();

  const signatureHash = crypto
    .createHash('sha256')
    .update(`${token}|${row.document_sha256}|${signerCpfCnpj}|${signedAtIso}|${ip}`)
    .digest('hex');

  await query(
    `UPDATE public.ged_signature_requests
     SET signer_name = $1,
         signer_cpf_cnpj = $2,
         status = 'signed',
         signature_hash = $3,
         signed_ip = $4,
         signed_user_agent = $5,
         signed_at = $6::timestamptz
     WHERE id = $7::uuid;`,
    [signerName.slice(0, 255), signerCpfCnpj, signatureHash, ip.slice(0, 100), userAgent.slice(0, 500), signedAtIso, row.id]
  );

  return NextResponse.json({
    success: true,
    signatureHash,
    signedAt: signedAtIso,
  });
}
