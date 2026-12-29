import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { assertSession, assertOrganization, authErrorResponse, extractOrgIdFromQuery } from '@/lib/authz';
import { extractDocumentTextWithGemini } from '@/lib/gemini';

const MAX_BYTES = 4 * 1024 * 1024; // 4 MB

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function GET(req: NextRequest) {
  try {
    const session = await assertSession(req);
    const org = await assertOrganization(session.userId, extractOrgIdFromQuery(req.nextUrl));

    const res = await query(
      `SELECT id, organization_id AS "orgId", title, file_name AS "fileName",
              file_size AS "fileSize", chunks_count AS chunks, status,
              to_char(created_at, 'DD/MM/YYYY') AS "uploadedAt"
       FROM public.knowledge_docs
       WHERE organization_id = $1::uuid
       ORDER BY created_at DESC;`,
      [org.organizationId]
    );

    return NextResponse.json({ success: true, docs: res.rows });
  } catch (error: any) {
    if (error?.name === 'AuthError') return authErrorResponse(error);
    console.error('[KnowledgeDocs GET]', error);
    return NextResponse.json({ error: 'Erro ao carregar documentos RAG.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await assertSession(req);
    const contentType = req.headers.get('content-type') || '';

    let rawOrgId: string | null = null;
    let title = '';
    let fileName = '';
    let fileSize = '0 KB';
    let contentText = '';

    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData();
      rawOrgId = typeof form.get('orgId') === 'string' ? String(form.get('orgId')) : null;
      const file = form.get('file');
      const customTitle = typeof form.get('title') === 'string' ? String(form.get('title')).trim() : '';

      if (!(file instanceof File)) {
        return NextResponse.json({ error: 'Selecione um arquivo válido.' }, { status: 400 });
      }
      if (file.size > MAX_BYTES) {
        return NextResponse.json({ error: 'Arquivo excede o limite de 4 MB.' }, { status: 400 });
      }

      fileName = file.name;
      title = customTitle || file.name;
      fileSize = formatBytes(file.size);

      const lowerName = file.name.toLowerCase();
      if (lowerName.endsWith('.txt') || lowerName.endsWith('.md') || lowerName.endsWith('.csv') || lowerName.endsWith('.json')) {
        contentText = await file.text();
      } else {
        const buf = Buffer.from(await file.arrayBuffer());
        const geminiOcr = await extractDocumentTextWithGemini({
          fileBuffer: buf,
          mimeType: file.type || (lowerName.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream'),
          fileName: file.name,
        }).catch(() => ({ configured: false, extractedText: '', detectedExpiryDate: null }));

        if (geminiOcr.extractedText) {
          contentText = geminiOcr.extractedText.slice(0, 50000);
        } else {
          const printable = buf.toString('utf8').replace(/[^\x20-\x7EÀ-ÿ\n\r\t]/g, ' ').replace(/\s{3,}/g, ' ').trim();
          contentText = printable.slice(0, 12000) || `Documento indexado: ${title} (${fileSize})`;
        }
      }
    } else {
      const body = await req.json();
      rawOrgId = typeof body?.orgId === 'string' ? body.orgId : null;
      title = String(body?.title || '').trim();
      fileName = String(body?.fileName || title || 'documento.txt').trim();
      fileSize = String(body?.fileSize || '1.0 KB').trim();
      contentText = String(body?.contentText || '').trim();
    }

    if (!title) {
      return NextResponse.json({ error: 'Título do documento é obrigatório.' }, { status: 400 });
    }

    const org = await assertOrganization(session.userId, rawOrgId);
    const chunks = Math.max(1, Math.ceil(contentText.length / 800));

    const inserted = await query(
      `INSERT INTO public.knowledge_docs (
         organization_id, title, file_name, file_size, chunks_count, status, content_text
       ) VALUES ($1::uuid, $2, $3, $4, $5, 'indexed', $6)
       RETURNING id, organization_id AS "orgId", title, file_name AS "fileName",
                 file_size AS "fileSize", chunks_count AS chunks, status,
                 to_char(created_at, 'DD/MM/YYYY') AS "uploadedAt";`,
      [org.organizationId, title.slice(0, 255), fileName.slice(0, 255), fileSize.slice(0, 50), chunks, contentText.slice(0, 50000)]
    );

    return NextResponse.json({ success: true, doc: inserted.rows[0] });
  } catch (error: any) {
    if (error?.name === 'AuthError') return authErrorResponse(error);
    console.error('[KnowledgeDocs POST]', error);
    return NextResponse.json({ error: 'Erro ao salvar documento RAG.' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = await assertSession(req);
    const org = await assertOrganization(session.userId, extractOrgIdFromQuery(req.nextUrl));
    const id = req.nextUrl.searchParams.get('id')?.trim() || '';
    if (!id) return NextResponse.json({ error: 'id é obrigatório.' }, { status: 400 });

    const del = await query(
      `DELETE FROM public.knowledge_docs WHERE id = $1::uuid AND organization_id = $2::uuid RETURNING id;`,
      [id, org.organizationId]
    );
    if (del.rowCount === 0) return NextResponse.json({ error: 'Documento não encontrado.' }, { status: 404 });

    return NextResponse.json({ success: true });
  } catch (error: any) {
    if (error?.name === 'AuthError') return authErrorResponse(error);
    console.error('[KnowledgeDocs DELETE]', error);
    return NextResponse.json({ error: 'Erro ao remover documento.' }, { status: 500 });
  }
}
