import crypto from 'crypto';
import { requireEnv } from '@/lib/env';

export interface CheckoutStatusTokenPayload {
  paymentId: string;
  domain: string;
  planId: string;
  email: string;
  cycle: 'monthly' | 'yearly';
  exp: number;
}

const DEFAULT_TTL_SECONDS = 24 * 60 * 60; // 24 horas

function signPayload(encodedPayload: string, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(encodedPayload)
    .digest('base64url');
}

export function createCheckoutStatusToken(
  data: Omit<CheckoutStatusTokenPayload, 'exp'>,
  ttlSeconds: number = DEFAULT_TTL_SECONDS
): string {
  const secret = requireEnv('AUTH_SECRET');
  const payload: CheckoutStatusTokenPayload = {
    paymentId: data.paymentId,
    domain: data.domain.trim().toLowerCase(),
    planId: data.planId,
    email: data.email.trim().toLowerCase(),
    cycle: data.cycle === 'yearly' ? 'yearly' : 'monthly',
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = signPayload(encodedPayload, secret);
  return `${encodedPayload}.${signature}`;
}

export function verifyCheckoutStatusToken(token: string | null | undefined): CheckoutStatusTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encodedPayload, signature] = parts;
  if (!encodedPayload || !signature) return null;

  let secret: string;
  try {
    secret = requireEnv('AUTH_SECRET');
  } catch {
    return null;
  }

  const expectedSignature = signPayload(encodedPayload, secret);
  const sigBuf = Buffer.from(signature, 'utf8');
  const expectedBuf = Buffer.from(expectedSignature, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as CheckoutStatusTokenPayload;
    if (
      !parsed
      || typeof parsed.paymentId !== 'string'
      || typeof parsed.domain !== 'string'
      || typeof parsed.planId !== 'string'
      || typeof parsed.email !== 'string'
      || (parsed.cycle !== 'monthly' && parsed.cycle !== 'yearly')
      || typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    if (parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
