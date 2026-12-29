import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { assertSession, assertOrganization, authErrorResponse, extractOrgIdFromQuery } from '@/lib/authz';
import { readGedFileFromVolume } from '@/lib/ged-storage';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await assertSession(req);
    const org = await assertOrganization(session.userId, extractOrgIdFromQuery(req.nextUrl));
    const { id } = await context.params;

    const res = await query(
      `SELECT file_name, mime_type, storage_path, content_base64
       FROM public.ged_documents
       WHERE id = $1::uuid AND organization_id = $2::uuid
       LIMIT 1;`,
      [id, org.organizationId]
    );
    const doc = res.rows[0];
    if (!doc) {
      return NextResponse.json({ error: 'Documento não encontrado.' }, { status: 404 });
    }

    const buffer = await readGedFileFromVolume({
      storagePath: doc.storage_path,
      contentBase64: doc.content_base64,
    });
    if (!buffer) {
      return NextResponse.json({ error: 'Conteúdo do arquivo indisponível.' }, { status: 404 });
    }

    const safeFileName = String(doc.file_name || 'documento').replace(/["\r\n]/g, '');
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': doc.mime_type || 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${safeFileName}"`,
        'Content-Length': String(buffer.length),
      },
    });
  } catch (error: unknown) {
    if ((error as { name?: string })?.name === 'AuthError') return authErrorResponse(error);
    console.error('[GED Download GET]', error);
    return NextResponse.json({ error: 'Erro ao baixar documento.' }, { status: 500 });
  }
}
