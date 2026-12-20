import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const compose = readFileSync(resolve(__dirname, '../../../docker-compose.yml'), 'utf8');

function blockOf(service: string): string {
  const marker = `\n  ${service}:`;
  const start = compose.indexOf(marker);
  expect(start).toBeGreaterThan(-1);
  const rest = compose.slice(start + marker.length);
  const end = rest.search(/\n\S/);
  return end === -1 ? rest : rest.slice(0, end);
}

describe('V4/V5 — Infraestrutura Docker Compose', () => {
  it('V5: porta 5432 do PostgreSQL nao exposta ao host (apenas rede interna matriz-network)', () => {
    const pg = blockOf('postgres');
    expect(pg).not.toMatch(/"5432:5432"/);
    expect(pg).not.toMatch(/5432\s*:\s*5432/);
  });

  it('V5: porta 6379 do Redis nao exposta ao host (apenas rede interna matriz-network)', () => {
    const redis = blockOf('redis');
    expect(redis).not.toMatch(/"6379:6379"/);
    expect(redis).not.toMatch(/6379\s*:\s*6379/);
  });

  it('V4: PostgreSQL possui healthcheck (pg_isready)', () => {
    expect(blockOf('postgres')).toContain('pg_isready -U matriz_admin -d matriz_db');
  });

  it('V4: Redis possui healthcheck (redis-cli ping)', () => {
    expect(blockOf('redis')).toContain('redis-cli');
    expect(blockOf('redis')).toContain('ping');
  });

  it('V4: Aplicacao Next.js possui healthcheck baseado em node (sem curl/wget)', () => {
    const app = blockOf('matriz-saas');
    expect(app).toContain("node");
    expect(app).toContain('localhost:3000');
  });

  it('V4: aplicacao depende do PostgreSQL e Redis saudaveis', () => {
    const app = blockOf('matriz-saas');
    expect(app).toContain('condition: service_healthy');
    expect(app).toContain('postgres:');
    expect(app).toContain('redis:');
  });

  it('rede proxy/Traefik nao e alterada (externo, mantida)', () => {
    expect(compose).toContain('proxy:');
    expect(compose).toContain('external: true');
    expect(compose).toContain('traefik.enable=true');
  });
});
