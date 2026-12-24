import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { assertSession, assertOrganization, authErrorResponse, extractOrgIdFromQuery } from '@/lib/authz';

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_CATEGORIES = new Set(['contrato', 'certidao', 'nota_fiscal', 'laudo', 'outro']);

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function computeStatus(expiresAt: string | null): 'valido' | 'alerta_vencimento' | 'vencido' {
  if (!expiresAt) return 'valido';
  const exp = new Date(`${expiresAt}T23:59:59`);
  if (Number.isNaN(exp.getTime())) return 'valido';
  const diffDays = (exp.getTime() - Date.now()) / (1000 * 60 * 60 * 24);
  if (diffDays < 0) return 'vencido';
  if (diffDays <= 30) return 'alerta_vencimento';
  return 'valido';
}

export async function GET(req: NextRequest) {
  try {
    const session = await assertSession(req);
    const org = await assertOrganization(session.userId, extractOrgIdFromQuery(req.nextUrl));

    const res = await query(
      `SELECT id, organization_id AS "orgId", title, file_name AS "fileName",
              category, file_size AS "fileSize",
              to_char(created_at, 'DD/MM/YYYY') AS "uploadedAt",
              to_char(expires_at, 'YYYY-MM-DD') AS "expiresAt",
              ocr_extracted_text AS "ocrExtractedText",
              whatsapp_synced AS "whatsappSynced"
       FROM public.ged_documents
       WHERE organization_id = $1::uuid
       ORDER BY created_at DESC;`,
      [org.organizationId]
    );

    const documents = res.rows.map((row: any) => ({
      ...row,
      status: computeStatus(row.expiresAt),
    }));

    return NextResponse.json({ success: true, documents });
  } catch (error: any) {
    if (error?.name === 'AuthError') return authErrorResponse(error);
    console.error('[GED GET]', error);
    return NextResponse.json({ error: 'Erro ao carregar documentos do GED.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await assertSession(req);
    const form = await req.formData();
    const rawOrgId = typeof form.get('orgId') === 'string' ? String(form.get('orgId')) : null;
    const org = await assertOrganization(session.userId, rawOrgId);

    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Selecione um arquivo para arquivar.' }, { status: 400 });
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json({ error: 'Arquivo excede o limite de 5 MB.' }, { status: 400 });
    }

    const title = String(form.get('title') || file.name).trim().slice(0, 255);
    const rawCategory = String(form.get('category') || 'outro').trim();
    const category = ALLOWED_CATEGORIES.has(rawCategory) ? rawCategory : 'outro';
    const rawExpires = String(form.get('expiresAt') || '').trim();
    const expiresAt = /^\d{4}-\d{2}-\d{2}$/.test(rawExpires) ? rawExpires : null;
    const manualNotes = String(form.get('notes') || '').trim();

    const buf = Buffer.from(await file.arrayBuffer());
    const contentBase64 = buf.toString('base64');
    const lowerName = file.name.toLowerCase();
    let ocrText = manualNotes;

    if (!ocrText && (lowerName.endsWith('.txt') || lowerName.endsWith('.md') || lowerName.endsWith('.csv') || lowerName.endsWith('.json'))) {
      ocrText = buf.toString('utf8').slice(0, 8000);
    } else if (!ocrText) {
      const printable = buf.toString('utf8').replace(/[^\x20-\x7EÀ-ÿ\n\r\t]/g, ' ').replace(/\s{3,}/g, ' ').trim();
      ocrText = printable.slice(0, 2000) || `Arquivo digitalizado: ${title} (${formatBytes(file.size)})`;
    }

    const status = computeStatus(expiresAt);

    const inserted = await query(
      `INSERT INTO public.ged_documents (
         organization_id, title, file_name, category, file_size, mime_type,
         content_base64, ocr_extracted_text, expires_at, status, whatsapp_synced
       ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9::date, $10, false)
       RETURNING id, organization_id AS "orgId", title, file_name AS "fileName",
                 category, file_size AS "fileSize",
                 to_char(created_at, 'DD/MM/YYYY') AS "uploadedAt",
                 to_char(expires_at, 'YYYY-MM-DD') AS "expiresAt",
                 ocr_extracted_text AS "ocrExtractedText",
                 whatsapp_synced AS "whatsappSynced", status;`,
      [
        org.organizationId,
        title,
        file.name.slice(0, 255),
        category,
        formatBytes(file.size),
        file.type || 'application/octet-stream',
        contentBase64,
        ocrText,
        expiresAt,
        status,
      ]
    );

    return NextResponse.json({ success: true, document: inserted.rows[0] });
  } catch (error: any) {
    if (error?.name === 'AuthError') return authErrorResponse(error);
    console.error('[GED POST]', error);
    return NextResponse.json({ error: 'Erro ao salvar documento no GED.' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = await assertSession(req);
    const org = await assertOrganization(session.userId, extractOrgIdFromQuery(req.nextUrl));
    const id = req.nextUrl.searchParams.get('id')?.trim() || '';
    if (!id) return NextResponse.json({ error: 'id é obrigatório.' }, { status: 400 });

    const del = await query(
      `DELETE FROM public.ged_documents WHERE id = $1::uuid AND organization_id = $2::uuid RETURNING id;`,
      [id, org.organizationId]
    );
    if (del.rowCount === 0) return NextResponse.json({ error: 'Documento não encontrado.' }, { status: 404 });

    return NextResponse.json({ success: true });
  } catch (error: any) {
    if (error?.name === 'AuthError') return authErrorResponse(error);
    console.error('[GED DELETE]', error);
    return NextResponse.json({ error: 'Erro ao excluir documento do GED.' }, { status: 500 });
  }
}
