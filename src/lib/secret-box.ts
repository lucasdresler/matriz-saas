import crypto from 'node:crypto';
import { requireEnv } from '@/lib/env';

const PREFIX = 'enc:v1:';

function deriveAesKey(): Buffer {
  const secret = requireEnv('AUTH_SECRET');
  return crypto.createHash('sha256').update(`agillex-secret-box:${secret}`).digest();
}

/**
 * Criptografa segredos de tenant (chaves de subconta Asaas, tokens OAuth Google)
 * usando AES-256-GCM com chave derivada de AUTH_SECRET. Nunca armazena texto plano.
 */
export function encryptTenantSecret(plaintext: string): string {
  const key = deriveAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

/**
 * Descriptografa um segredo previamente cifrado com encryptTenantSecret.
 */
export function decryptTenantSecret(ciphertext: string): string {
  if (!ciphertext || !ciphertext.startsWith(PREFIX)) {
    throw new Error('Formato de segredo criptografado inválido.');
  }
  const rest = ciphertext.slice(PREFIX.length);
  const [ivB64, tagB64, dataB64] = rest.split('.');
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error('Payload de segredo criptografado corrompido.');
  }
  const key = deriveAesKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64url')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}
