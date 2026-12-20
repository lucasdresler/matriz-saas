import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const COMPOSE = fileURLToPath(new URL('../../../docker-compose.yml', import.meta.url));
const ENV_EXAMPLE = fileURLToPath(new URL('../../../.env.example', import.meta.url));

describe('docker-compose.yml — ausência de credenciais e connection strings literais', () => {
  const content = readFileSync(COMPOSE, 'utf-8');

  it('não contém connection strings PostgreSQL com credenciais embutidas', () => {
    expect(content).not.toMatch(/postgresql:\/\//);
  });

  it('não contém senhas, chaves de API ou tokens literais', () => {
    expect(content).not.toMatch(/MatrizSecurePass/);
    expect(content).not.toMatch(/MatrizSuperSecret/);
    expect(content).not.toMatch(/\b[a-f0-9]{64}\b/i);
    expect(content).not.toMatch(/(?:API_KEY|SECRET|TOKEN|PASSWORD)\s*[:=]\s*['"]?[A-Za-z0-9+/=_-]{24,}/i);
  });

  it('não expõe POSTGRES_PASSWORD com valor direto', () => {
    expect(content).not.toMatch(/POSTGRES_PASSWORD=/);
  });

  it('usa passagem de ambiente (sem valor) para os segredos da aplicação e infraestrutura', () => {
    for (const secret of [
      '- DATABASE_URL',
      '- EVOLUTION_API_KEY',
      '- AUTHENTICATION_API_KEY',
      '- DATABASE_CONNECTION_URI',
      '- POSTGRES_PASSWORD',
    ]) {
      expect(content).toContain(secret);
    }
  });

  it('mantém as variáveis obrigatórias da aplicação como referência de ambiente', () => {
    for (const secret of [
      '- AUTH_SECRET',
      '- ASAAS_API_KEY',
      '- ASAAS_WEBHOOK_TOKEN',
      '- ALLLOGIC_PARTNERS_WEBHOOK_URL',
      '- ALLLOGIC_PARTNERS_WEBHOOK_SECRET',
      '- ALLLOGIC_PARTNERS_LEAD_LOOKUP_URL',
      '- ALLLOGIC_PARTNERS_LEAD_CONVERSION_URL',
      '- API_SECRET_KEY',
      '- WHM_HOST',
      '- WHM_PORT',
      '- WHM_USER',
      '- WHM_API_TOKEN',
      '- HUB_WEBHOOK_SECRET',
      '- DEFAULT_TRIAL_PASSWORD',
      '- ADMIN_EMAIL',
      '- ADMIN_PASSWORD',
    ]) {
      expect(content).toContain(secret);
    }
  });
});


describe('.env.example — template sem segredos ativos', () => {
  const content = readFileSync(ENV_EXAMPLE, 'utf-8');
  const secretKeys = [
    'AUTH_SECRET',
    'POSTGRES_PASSWORD',
    'ASAAS_API_KEY',
    'ASAAS_WEBHOOK_TOKEN',
    'API_SECRET_KEY',
    'WHM_API_TOKEN',
    'EVOLUTION_API_KEY',
    'AUTHENTICATION_API_KEY',
    'HUB_WEBHOOK_SECRET',
    'DEFAULT_TRIAL_PASSWORD',
    'ADMIN_PASSWORD',
    'ALLLOGIC_PARTNERS_WEBHOOK_SECRET',
  ];

  it('usa marcadores replace-with para todos os campos secretos', () => {
    for (const key of secretKeys) {
      const line = content.split(/\r?\n/).find((item) => item.startsWith(key + '='));
      expect(line, key + ' deve existir no template').toBeDefined();
      expect(line, key + ' deve ser apenas marcador').toMatch(/^([A-Z0-9_]+)=replace-with-/);
    }
  });

  it('não aponta endpoints Partners para produção', () => {
    expect(content).toContain('ALLLOGIC_PARTNERS_WEBHOOK_URL=https://partners-homologacao.example.invalid/');
    expect(content).toContain('ALLLOGIC_PARTNERS_LEAD_LOOKUP_URL=https://partners-homologacao.example.invalid/');
    expect(content).not.toContain('https://alllogiconline.com.br/api/affiliate-');
    expect(content).not.toContain('https://www.alllogiconline.com.br/api/affiliate-');
  });

  it('mantém a conversão opcional sem endpoint ativo no template', () => {
    expect(content.split(/\r?\n/)).toContain('ALLLOGIC_PARTNERS_LEAD_CONVERSION_URL=');
  });
});
