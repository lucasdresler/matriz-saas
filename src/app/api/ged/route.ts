import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { assertSession, assertOrganization, authErrorResponse, extractOrgIdFromQuery } from '@/lib/authz';
import { assertPlanEntitlement } from '@/lib/plan-entitlements';
import { deleteGedFileFromVolume, saveGedFileToVolume } from '@/lib/ged-storage';
import { extractDocumentTextWithGemini } from '@/lib/gemini';

const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB por arquivo em disco/volume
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
    const ent = await assertPlanEntitlement(org.organizationId, 'ged');

    const res = await query(
      `SELECT d.id, d.organization_id AS "orgId", d.title, d.file_name AS "fileName",
              d.category, d.file_size AS "fileSize", COALESCE(d.size_bytes, 0)::bigint AS "sizeBytes",
              d.sha256_hash AS "sha256Hash",
              to_char(d.created_at, 'DD/MM/YYYY') AS "uploadedAt",
              to_char(d.expires_at, 'YYYY-MM-DD') AS "expiresAt",
              d.ocr_extracted_text AS "ocrExtractedText",
              d.whatsapp_synced AS "whatsappSynced",
              sr.status AS "signatureStatus",
              sr.signer_name AS "signerName",
              sr.signature_hash AS "signatureHash",
              to_char(sr.signed_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') AS "signedAt",
              sr.token AS "signatureToken"
       FROM public.ged_documents d
       LEFT JOIN LATERAL (
         SELECT status, signer_name, signature_hash, signed_at, token
         FROM public.ged_signature_requests
         WHERE document_id = d.id
         ORDER BY created_at DESC
         LIMIT 1
       ) sr ON true
       WHERE d.organization_id = $1::uuid
       ORDER BY d.created_at DESC;`,
      [org.organizationId]
    ).catch(async () =>
      query(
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
      )
    );

    let storageUsedBytes = 0;
    const documents = res.rows.map((row: any) => {
      storageUsedBytes += Number(row.sizeBytes ?? 0);
      return {
        ...row,
        sizeBytes: Number(row.sizeBytes ?? 0),
        status: computeStatus(row.expiresAt),
      };
    });

    return NextResponse.json({
      success: true,
      documents,
      storageUsedBytes,
      storageLimitBytes: ent.quotas.gedStorageBytesLimit,
    });
  } catch (error: any) {
    if (error?.name === 'AuthError') return authErrorResponse(error);
    if (error?.statusCode) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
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
    const ent = await assertPlanEntitlement(org.organizationId, 'ged');

    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Selecione um arquivo para arquivar.' }, { status: 400 });
    }
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json({ error: 'Arquivo individual excede o limite de 25 MB.' }, { status: 400 });
    }

    const usageRes = await query(
      `SELECT COALESCE(SUM(size_bytes), 0)::bigint AS used FROM public.ged_documents WHERE organization_id = $1::uuid;`,
      [org.organizationId]
    ).catch(() => ({ rows: [{ used: 0 }] }));
    const usedBytes = Number(usageRes.rows[0]?.used ?? 0);
    if (!ent.isMaster && usedBytes + file.size > ent.quotas.gedStorageBytesLimit) {
      return NextResponse.json(
        { error: 'Cota de armazenamento em nuvem do seu plano foi atingida. Faça upgrade para ampliar.' },
        { status: 403 }
      );
    }

    const title = String(form.get('title') || file.name).trim().slice(0, 255);
    const rawCategory = String(form.get('category') || 'outro').trim();
    const category = ALLOWED_CATEGORIES.has(rawCategory) ? rawCategory : 'outro';
    const rawExpires = String(form.get('expiresAt') || '').trim();
    let expiresAt = /^\d{4}-\d{2}-\d{2}$/.test(rawExpires) ? rawExpires : null;
    const manualNotes = String(form.get('notes') || '').trim();

    const buf = Buffer.from(await file.arrayBuffer());
    const mimeType = file.type || 'application/octet-stream';
    const saved = await saveGedFileToVolume({
      organizationId: org.organizationId,
      fileName: file.name,
      buffer: buf,
    });

    const lowerName = file.name.toLowerCase();
    let ocrText = manualNotes;

    if (!ocrText && (lowerName.endsWith('.txt') || lowerName.endsWith('.md') || lowerName.endsWith('.csv') || lowerName.endsWith('.json'))) {
      ocrText = buf.toString('utf8').slice(0, 20000);
    } else if (!ocrText) {
      const geminiOcr = await extractDocumentTextWithGemini({
        fileBuffer: buf,
        mimeType,
        fileName: file.name,
      }).catch(() => ({ configured: false, extractedText: '', detectedExpiryDate: null }));

      if (geminiOcr.extractedText) {
        ocrText = geminiOcr.extractedText;
      } else {
        const printable = buf.toString('utf8').replace(/[^\x20-\x7EÀ-ÿ\n\r\t]/g, ' ').replace(/\s{3,}/g, ' ').trim();
        ocrText = printable.slice(0, 4000) || `Arquivo armazenado: ${title} (${formatBytes(file.size)})`;
      }

      if (!expiresAt && geminiOcr.detectedExpiryDate) {
        expiresAt = geminiOcr.detectedExpiryDate;
      }
    }

    const status = computeStatus(expiresAt);

    const inserted = await query(
      `INSERT INTO public.ged_documents (
         organization_id, title, file_name, category, file_size, mime_type,
         storage_path, size_bytes, sha256_hash, ocr_extracted_text, expires_at, status, whatsapp_synced
       ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::date, $12, false)
       RETURNING id, organization_id AS "orgId", title, file_name AS "fileName",
                 category, file_size AS "fileSize", COALESCE(size_bytes, 0)::bigint AS "sizeBytes",
                 sha256_hash AS "sha256Hash",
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
        mimeType.slice(0, 100),
        saved.relativePath,
        saved.sizeBytes,
        saved.sha256,
        ocrText,
        expiresAt,
        status,
      ]
    );

    return NextResponse.json({ success: true, document: inserted.rows[0] });
  } catch (error: any) {
    if (error?.name === 'AuthError') return authErrorResponse(error);
    if (error?.statusCode) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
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
      `DELETE FROM public.ged_documents WHERE id = $1::uuid AND organization_id = $2::uuid RETURNING id, storage_path;`,
      [id, org.organizationId]
    );
    if (del.rowCount === 0) return NextResponse.json({ error: 'Documento não encontrado.' }, { status: 404 });

    await deleteGedFileFromVolume(del.rows[0]?.storage_path);
    return NextResponse.json({ success: true });
  } catch (error: any) {
    if (error?.name === 'AuthError') return authErrorResponse(error);
    console.error('[GED DELETE]', error);
    return NextResponse.json({ error: 'Erro ao excluir documento do GED.' }, { status: 500 });
  }
}
