/**
 * Validação centralizada de variáveis de ambiente obrigatórias.
 *
 * Nunca insere valores de fallback (default) para segredos. Quando uma
 * variável obrigatória está ausente, lança erro explícito para que a
 * aplicação falhe no início em vez de operar com credenciais inválidas.
 */

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.length === 0) {
    throw new Error(
      `Variável de ambiente obrigatória não definida: ${name}. Defina-a no ambiente de execução antes de iniciar a aplicação.`
    );
  }
  return value;
}

export function optionalEnv(name: string): string | undefined {
  const value = process.env[name];
  return value || undefined;
}
