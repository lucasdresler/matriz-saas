import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { optionalEnv } from '@/lib/env';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getGedStorageRoot(): string {
  const configured = optionalEnv('GED_STORAGE_DIR')?.trim();
  if (configured) return path.resolve(configured);
  return path.resolve(process.cwd(), 'storage', 'ged');
}

function resolveSafePath(relativePath: string): string {
  const root = getGedStorageRoot();
  const normalized = path.normalize(relativePath).replace(/^(\.\.(\/|\\|$))+/, '');
  const full = path.resolve(root, normalized);
  if (!full.startsWith(root + path.sep) && full !== root) {
    throw new Error('Caminho de armazenamento GED inválido.');
  }
  return full;
}

export function computeSha256(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export async function saveGedFileToVolume(params: {
  organizationId: string;
  fileName: string;
  buffer: Buffer;
}): Promise<{ relativePath: string; sha256: string; sizeBytes: number }> {
  if (!UUID_REGEX.test(params.organizationId)) {
    throw new Error('organizationId inválido para armazenamento GED.');
  }

  const ext = path.extname(params.fileName || '').replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
  const fileKey = `${crypto.randomUUID()}${ext}`;
  const relativePath = path.join(params.organizationId, fileKey);
  const fullPath = resolveSafePath(relativePath);

  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(/*turbopackIgnore: true*/ fullPath, params.buffer);

  return {
    relativePath,
    sha256: computeSha256(params.buffer),
    sizeBytes: params.buffer.length,
  };
}

export async function readGedFileFromVolume(params: {
  storagePath?: string | null;
  contentBase64?: string | null;
}): Promise<Buffer | null> {
  if (params.storagePath) {
    try {
      const fullPath = resolveSafePath(params.storagePath);
      return await fs.readFile(/*turbopackIgnore: true*/ fullPath);
    } catch {
      // Fallback para registro legado em Base64 se presente
    }
  }
  if (params.contentBase64) {
    return Buffer.from(params.contentBase64, 'base64');
  }
  return null;
}

export async function deleteGedFileFromVolume(storagePath?: string | null): Promise<void> {
  if (!storagePath) return;
  try {
    const fullPath = resolveSafePath(storagePath);
    await fs.unlink(/*turbopackIgnore: true*/ fullPath);
  } catch {
    // Arquivo pode não existir mais ou pertencer a armazenamento legado
  }
}
