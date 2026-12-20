/**
 * Validação somente leitura (ETAPA 22) da classe WhmService contra o servidor
 * WHM Cloudweby configurado em .env.homologacao.
 *
 * Executa exclusivamente quando HOMOLOGACAO_WHM_RO=1 e HOMOL_WHM_API_TOKEN
 * estão definidos no ambiente de execução. Não cria, altera ou exclui contas.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { WhmService } from '@/lib/whm';

const runLiveWhmRo =
  process.env.HOMOLOGACAO_WHM_RO === '1' &&
  typeof process.env.HOMOL_WHM_HOST === 'string' &&
  process.env.HOMOL_WHM_HOST.length > 0 &&
  typeof process.env.HOMOL_WHM_USER === 'string' &&
  process.env.HOMOL_WHM_USER.length > 0 &&
  typeof process.env.HOMOL_WHM_API_TOKEN === 'string' &&
  process.env.HOMOL_WHM_API_TOKEN.length >= 16;

describe.runIf(runLiveWhmRo)('ETAPA 22 — WhmService somente leitura contra Cloudweby WHM', () => {
  beforeAll(() => {
    process.env.WHM_HOST = process.env.HOMOL_WHM_HOST!;
    process.env.WHM_PORT = process.env.HOMOL_WHM_PORT || '2087';
    process.env.WHM_USER = process.env.HOMOL_WHM_USER!;
    process.env.WHM_API_TOKEN = process.env.HOMOL_WHM_API_TOKEN!;
  });

  it('hasCredentials aceita credenciais válidas e listAccounts retorna contas ativas', async () => {
    const svc = new WhmService();
    expect(svc.hasCredentials()).toBe(true);

    const accounts = await svc.listAccounts();
    expect(Array.isArray(accounts)).toBe(true);
    expect(accounts.length).toBeGreaterThanOrEqual(1);
    expect(accounts.some((a) => a.domain === 'alllogiconline.com.br')).toBe(true);
  });

  it('getAccountByDomain localiza exatamente alllogiconline.com.br sem confundir alllogic.com.br', async () => {
    const svc = new WhmService();
    const account = await svc.getAccountByDomain('alllogiconline.com.br');

    expect(account).not.toBeNull();
    expect(account?.domain).toBe('alllogiconline.com.br');
    expect(account?.username).toBe('alllogiconline');
    expect(account?.plan).toBe('top_premium');
    expect(account?.suspended).toBe(false);
    expect(account?.ip).toBe('177.104.163.165');
  });
});
