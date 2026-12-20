import crypto from 'crypto';

/**
 * Comparação segura (tempo constante) do token de autenticação do webhook Asaas.
 *
 * Asaas NÃO assina o corpo com HMAC: a autenticação é feita pelo authToken
 * configurado no webhook, enviado no header `asaas-access-token`. Tanto o
 * header quanto o token esperado são hasheados antes da comparação para evitar
 * vazamento de tamanho via timing.
 *
 * Sem fallback; sem exposição do token em logs.
 */
export function secureAsaasTokenCompare(received: string, expected: string): boolean {
  const receivedHash = crypto.createHash('sha256').update(received, 'utf8').digest();
  const expectedHash = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(receivedHash, expectedHash);
}
