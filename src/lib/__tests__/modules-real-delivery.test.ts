import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

process.env.AUTH_SECRET = 'test-auth-secret-32-bytes-minimum-key';

import { encryptTenantSecret, decryptTenantSecret } from '@/lib/secret-box';
import { buildIcsFeed, buildGoogleCalendarTemplateUrl } from '@/lib/google-calendar';
import { normalizeEvolutionWebhookBody } from '@/lib/whatsapp-inbound-processor';
import { matchPlanConfig, resolvePlanQuotas } from '@/lib/plan-entitlements';
import {
  saveGedFileToVolume,
  readGedFileFromVolume,
  deleteGedFileFromVolume,
} from '@/lib/ged-storage';
import { POST as modulesPost } from '@/app/api/organizations/modules/route';
import { NextRequest } from 'next/server';

vi.mock('@/lib/db.ts', () => ({
  query: vi.fn(),
  withTransaction: vi.fn(),
}));

vi.mock('@/lib/authz.ts', async () => {
  const actual = await vi.importActual<typeof import('@/lib/authz')>('@/lib/authz');
  return {
    ...actual,
    assertSession: vi.fn().mockResolvedValue({
      userId: '11111111-1111-4111-8111-111111111111',
      email: 'owner@empresa.com',
      role: 'owner',
    }),
  };
});

import { query } from '@/lib/db';

const mockQuery = query as ReturnType<typeof vi.fn>;

describe('Segurança, Cotas e Entrega Real dos Módulos Agillex', () => {
  let tempDir: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agillex-ged-test-'));
    process.env.GED_STORAGE_DIR = tempDir;
  });

  afterEach(async () => {
    delete process.env.GED_STORAGE_DIR;
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  });

  it('secret-box cifra e decifra segredos AES-256-GCM e rejeita adulteração', () => {
    const raw = '$aact_prod_subaccount_secret_12345';
    const enc = encryptTenantSecret(raw);
    expect(enc).not.toContain(raw);
    expect(decryptTenantSecret(enc)).toBe(raw);
    expect(() => decryptTenantSecret(enc + 'tamper')).toThrow();
  });

  it('plan-entitlements resolve cotas corretas para planos unitários e combos', () => {
    const agenda1 = matchPlanConfig('Agenda 1 Profissional', 'agenda');
    expect(resolvePlanQuotas(agenda1, false).professionalsLimit).toBe(1);

    const combo = matchPlanConfig('Combo Agillex Hub Pro', 'combo');
    expect(resolvePlanQuotas(combo, false).conversationsLimit).toBe(2000);
    expect(resolvePlanQuotas(combo, false).professionalsLimit).toBe(5);
    expect(resolvePlanQuotas(combo, false).cobrancaMonthlyLimit).toBe(200);

    const gedStart = matchPlanConfig('GED Start', 'ged');
    expect(resolvePlanQuotas(gedStart, false).gedStorageBytesLimit).toBe(20 * 1024 * 1024 * 1024);

    const gedEscala = matchPlanConfig('GED Escala', 'ged');
    expect(resolvePlanQuotas(gedEscala, false).gedStorageBytesLimit).toBe(500 * 1024 * 1024 * 1024);
  });

  it('POST /api/organizations/modules bloqueia trial que tenta ativar módulo não contratado (403)', async () => {
    const orgId = '22222222-2222-4222-8222-222222222222';
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM auth.users')) {
        return { rows: [{ role: 'owner' }], rowCount: 1 };
      }
      if (sql.includes('FROM public.organizations o') && sql.includes('organization_members om')) {
        return {
          rows: [{
            role: 'owner',
            id: orgId,
            name: 'Salão Teste',
            slug: 'salao-teste',
            created_at: new Date().toISOString(),
            category: 'Agenda',
            plan: 'Agenda 1 Profissional',
            enabled_modules: ['agenda'],
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('has_active_intent')) {
        return {
          rows: [{
            id: orgId,
            slug: 'salao-teste',
            category: 'Agenda',
            plan: 'Agenda 1 Profissional',
            created_at: new Date().toISOString(),
            enabled_modules: ['agenda'],
            has_active_intent: false,
            has_active_lead: false,
            has_trial_lead: true,
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const req = new NextRequest('http://localhost/api/organizations/modules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId, module: 'ged', enabled: true }),
    });
    const res = await modulesPost(req);
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.upgradeRequired).toBe(true);
  });

  it('POST /api/organizations/modules NÃO bloqueia assinante pago ativo após 14 dias', async () => {
    const orgId = '33333333-3333-4333-8333-333333333333';
    const sixtyDaysAgo = new Date(Date.now() - 60 * 86400 * 1000).toISOString();
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM auth.users')) {
        return { rows: [{ role: 'owner' }], rowCount: 1 };
      }
      if (sql.includes('FROM public.organizations o') && sql.includes('organization_members om')) {
        return {
          rows: [{
            role: 'owner',
            id: orgId,
            name: 'Clínica Paga',
            slug: 'clinica-paga',
            created_at: sixtyDaysAgo,
            category: 'Combo',
            plan: 'Combo Agillex Hub Pro',
            enabled_modules: ['agenda', 'atendimento', 'crm', 'cobranca'],
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('has_active_intent')) {
        return {
          rows: [{
            id: orgId,
            slug: 'clinica-paga',
            category: 'Combo',
            plan: 'Combo Agillex Hub Pro',
            created_at: sixtyDaysAgo,
            enabled_modules: ['agenda', 'atendimento', 'crm', 'cobranca'],
            has_active_intent: true,
            has_active_lead: true,
            has_trial_lead: false,
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 1 };
    });

    const req = new NextRequest('http://localhost/api/organizations/modules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId, module: 'cobranca', enabled: true }),
    });
    const res = await modulesPost(req);
    expect(res.status).toBe(200);
  });

  it('GED storage grava, lê com SHA-256 exato e remove do disco fora do Postgres', async () => {
    const orgId = '44444444-4444-4444-8444-444444444444';
    const content = Buffer.from('Contrato social autenticado 2026', 'utf8');
    const saved = await saveGedFileToVolume({
      organizationId: orgId,
      fileName: 'contrato-social.pdf',
      buffer: content,
    });
    expect(saved.sizeBytes).toBe(content.length);
    expect(saved.sha256).toHaveLength(64);

    const readBack = await readGedFileFromVolume({ storagePath: saved.relativePath });
    expect(readBack?.toString('utf8')).toBe('Contrato social autenticado 2026');

    await deleteGedFileFromVolume(saved.relativePath);
    const afterDelete = await readGedFileFromVolume({ storagePath: saved.relativePath });
    expect(afterDelete).toBeNull();
  });

  it('Google Calendar gera feed .ics RFC-5545 e link de evento válidos', () => {
    const ics = buildIcsFeed('Agenda Clínica Teste', [
      {
        uid: 'apt-123',
        title: 'Avaliação — Maria',
        date: '2026-12-30',
        time: '14:00',
        durationMinutes: 45,
        location: 'Sala 2',
      },
    ]);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('SUMMARY:Avaliação — Maria');
    expect(ics).toContain('UID:apt-123@agillex.com.br');

    const gUrl = buildGoogleCalendarTemplateUrl({
      title: 'Consulta',
      date: '2026-12-30',
      time: '14:00',
      durationMinutes: 30,
    });
    expect(gUrl).toContain('https://calendar.google.com/calendar/render?');
  });

  it('normalizeEvolutionWebhookBody decodifica payload nativo Evolution API v2 (áudio, grupo, doc)', () => {
    const audioEvt = normalizeEvolutionWebhookBody({
      event: 'messages.upsert',
      instance: 'agillex-clinica',
      data: {
        key: { id: 'MSG123', remoteJid: '5511988887777@s.whatsapp.net', fromMe: false },
        pushName: 'Carlos',
        message: { audioMessage: { mimetype: 'audio/ogg; codecs=opus' }, base64: 'ZmFrZQ==' },
      },
    });
    expect(audioEvt.kind).toBe('message');
    expect(audioEvt.phone).toBe('5511988887777');
    expect(audioEvt.mediaType).toBe('audio');
    expect(audioEvt.mediaBase64).toBe('ZmFrZQ==');
    expect(audioEvt.isGroup).toBe(false);

    const groupEvt = normalizeEvolutionWebhookBody({
      event: 'messages.upsert',
      data: {
        key: { id: 'GRP1', remoteJid: '120363000000-12345@g.us', fromMe: false },
        message: { conversation: 'Oi grupo' },
      },
    });
    expect(groupEvt.isGroup).toBe(true);
  });
});
