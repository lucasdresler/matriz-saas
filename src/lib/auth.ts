import crypto from 'crypto';
import { requireEnv } from '@/lib/env';

export const SESSION_COOKIE_NAME = 'agillex_session';
const AUTH_SECRET = requireEnv('AUTH_SECRET');
const OLD_AUTH_SECRET = process.env.OLD_AUTH_SECRET || '';

/**
 * Gera uma senha provisória com entropia criptográfica.
 *
 * Quando `DEFAULT_TRIAL_PASSWORD` está definida via variável de ambiente, usa
 * esse valor. Caso contrário, gera uma senha aleatória de alta entropia — nunca
 * usa um default fixo e previsível (ex.: 'mudar123').
 */
export function generateTemporaryPassword(): string {
  const envPassword = process.env.DEFAULT_TRIAL_PASSWORD;
  if (envPassword && envPassword.length >= 8) {
    return envPassword;
  }
  return crypto.randomBytes(16).toString('base64url');
}

/**
 * Cria hash seguro da senha com scrypt e salt criptográfico
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, 64);
  return `${salt}:${derivedKey.toString('hex')}`;
}

/**
 * Verifica se a senha corresponde ao hash armazenado
 */
export function verifyPassword(password: string, combined: string): boolean {
  try {
    const [salt, key] = combined.split(':');
    if (!salt || !key) return false;
    const derivedKey = crypto.scryptSync(password, salt, 64);
    const keyBuf = Buffer.from(key, 'hex');
    if (keyBuf.length !== derivedKey.length) return false;
    return crypto.timingSafeEqual(keyBuf, derivedKey);
  } catch {
    return false;
  }
}

/**
 * Gera token assinado com HMAC-SHA256 (compatível com Edge Runtime e Node.js)
 */
export async function signSessionToken(payload: Record<string, any>): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(AUTH_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const payloadString = JSON.stringify({
    ...payload,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30, // 30 dias
  });

  const b64Data = Buffer.from(payloadString).toString('base64url');
  const signature = await crypto.subtle.sign('HMAC', key, enc.encode(b64Data));
  const b64Sig = Buffer.from(signature).toString('base64url');

  return `${b64Data}.${b64Sig}`;
}

/**
 * Valida o token de sessão e retorna o payload decodificado
 */
export async function verifySessionToken(token: string): Promise<Record<string, any> | null> {
  try {
    if (!token || !token.includes('.')) return null;
    const [b64Data, b64Sig] = token.split('.');
    if (!b64Data || !b64Sig) return null;

    // Fase 2: Tentar verificar com AMBAS as chaves durante transicao de AUTH_SECRET
    const keysToTry = [];
    if (AUTH_SECRET) keysToTry.push(AUTH_SECRET);
    if (OLD_AUTH_SECRET) keysToTry.push(OLD_AUTH_SECRET);

    let verified = false;

    for (const key of keysToTry) {
      try {
        const keyObj = await crypto.subtle.importKey(
          'raw',
          new TextEncoder().encode(key),
          { name: 'HMAC', hash: 'SHA-256' },
          false,
          ['verify']
        );
        const sigBuf = Buffer.from(b64Sig, 'base64url');
        const isValid = await crypto.subtle.verify('HMAC', keyObj, sigBuf, new TextEncoder().encode(b64Data));
        if (isValid) {
          verified = true;
          break;
        }
      } catch {
        continue;
      }
    }

    if (!verified) {
      return null;
    }

    const jsonStr = Buffer.from(b64Data, 'base64url').toString('utf-8');
    const payload = JSON.parse(jsonStr);

    // Checar expiracao
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}
