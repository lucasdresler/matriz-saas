import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const startWhatsapp = vi.fn();
const startAsaasRecovery = vi.fn();
const startAsaasOutbox = vi.fn();

vi.mock('@/lib/workers/whatsapp-recovery-worker', () => ({
  startWhatsappRecoveryScheduler: startWhatsapp,
}));
vi.mock('@/lib/workers/asaas-recovery-worker', () => ({
  startAsaasRecoveryScheduler: startAsaasRecovery,
}));
vi.mock('@/lib/workers/asaas-outbox-worker', () => ({
  startAsaasOutboxScheduler: startAsaasOutbox,
}));

vi.mock('@/lib/db', () => ({
  query: vi.fn(),
}));
vi.mock('@/lib/plan-entitlements', () => ({
  getOrganizationEntitlements: vi.fn(),
}));
vi.mock('@/lib/evolution', () => ({
  downloadEvolutionMediaBase64: vi.fn(),
  sendTenantWhatsAppText: vi.fn(),
}));
vi.mock('@/lib/gemini', () => ({
  extractDocumentTextWithGemini: vi.fn(),
  generateWhatsAppReplyWithGemini: vi.fn(),
  isGeminiConfigured: vi.fn(() => true),
}));

import { query } from '@/lib/db';
import { getOrganizationEntitlements } from '@/lib/plan-entitlements';
import { generateWhatsAppReplyWithGemini } from '@/lib/gemini';
import { sendTenantWhatsAppText } from '@/lib/evolution';
import {
  normalizeEvolutionWebhookBody,
  processWhatsAppInboundAutomation,
} from '@/lib/whatsapp-inbound-processor';

describe('instrumentation.ts — bootstrap automático dos workers', () => {
  const prevRuntime = process.env.NEXT_RUNTIME;
  const prevPhase = process.env.NEXT_PHASE;

  beforeEach(() => {
    startWhatsapp.mockClear();
    startAsaasRecovery.mockClear();
    startAsaasOutbox.mockClear();
    vi.resetModules();
  });

  afterEach(() => {
    if (prevRuntime === undefined) delete process.env.NEXT_RUNTIME;
    else process.env.NEXT_RUNTIME = prevRuntime;

    if (prevPhase === undefined) delete process.env.NEXT_PHASE;
    else process.env.NEXT_PHASE = prevPhase;
  });

  it('inicia os 3 schedulers quando NEXT_RUNTIME=nodejs fora do build', async () => {
    process.env.NEXT_RUNTIME = 'nodejs';
    delete process.env.NEXT_PHASE;
    const { register } = await import('@/instrumentation');
    await register();
    expect(startWhatsapp).toHaveBeenCalledTimes(1);
    expect(startAsaasRecovery).toHaveBeenCalledTimes(1);
    expect(startAsaasOutbox).toHaveBeenCalledTimes(1);
  });

  it('não inicia schedulers no runtime edge ou durante phase-production-build', async () => {
    process.env.NEXT_RUNTIME = 'edge';
    delete process.env.NEXT_PHASE;
    const { register } = await import('@/instrumentation');
    await register();

    process.env.NEXT_RUNTIME = 'nodejs';
    process.env.NEXT_PHASE = 'phase-production-build';
    await register();

    expect(startWhatsapp).not.toHaveBeenCalled();
    expect(startAsaasRecovery).not.toHaveBeenCalled();
    expect(startAsaasOutbox).not.toHaveBeenCalled();
  });
});

describe('whatsapp-inbound-processor — skipAiReply (evita resposta dupla com n8n)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('normaliza skipAiReply=true e string "true" em payload plano do n8n', () => {
    expect(normalizeEvolutionWebhookBody({ phone: '5511999999999', message: 'Oi', skipAiReply: true }).skipAiReply).toBe(true);
    expect(normalizeEvolutionWebhookBody({ phone: '5511999999999', message: 'Oi', skipAiReply: 'true' }).skipAiReply).toBe(true);
    expect(normalizeEvolutionWebhookBody({ phone: '5511999999999', message: 'Oi' }).skipAiReply).toBe(false);
  });

  it('não chama Gemini nem sendTenantWhatsAppText quando skipAiReply=true', async () => {
    vi.mocked(query).mockResolvedValueOnce({
      rows: [{ id: 'org-1', name: 'AllLogic Online', slug: 'alllogic', ai_active: true }],
    } as any);
    vi.mocked(getOrganizationEntitlements).mockResolvedValueOnce({
      isTrialExpired: false,
      isMaster: true,
      allowedModules: ['atendimento'],
      quotas: { conversationsLimit: 2000, gedStorageBytesLimit: 1000 },
    } as any);

    await processWhatsAppInboundAutomation({
      organizationId: 'org-1',
      instanceName: 'agillex-homologacao',
      leadId: 'lead-1',
      phoneDigits: '5511999999999',
      customerName: 'Contato Teste',
      sender: 'lead',
      message: 'Quero saber sobre Agillex Hub',
      mediaType: 'text',
      mediaUrl: null,
      skipAiReply: true,
    });

    expect(generateWhatsAppReplyWithGemini).not.toHaveBeenCalled();
    expect(sendTenantWhatsAppText).not.toHaveBeenCalled();
  });
});
