import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Caminhos absolutos (vi.mock é içado acima de qualquer declaração de
// variável do módulo, então não podem referenciar consts definidas abaixo).
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: vi.fn(),
}));
vi.mock('@/app/RootLayoutClient', () => ({
  default: () => null,
}));
vi.mock('@/components/Header', () => ({
  default: () => null,
}));
vi.mock('@/components/Footer', () => ({
  default: () => null,
}));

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

async function importLayout() {
  return import('@/app/layout');
}

function clearStarters() {
  startWhatsapp.mockClear();
  startAsaasRecovery.mockClear();
  startAsaasOutbox.mockClear();
}

describe('layout.tsx — W-2 (worker não inicia durante next build)', () => {
  beforeEach(() => {
    clearStarters();
    vi.restoreAllMocks();
    vi.resetModules();
    delete process.env.NEXT_PHASE;
    process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
  });

  afterEach(() => {
    delete process.env.NEXT_PHASE;
    delete process.env.DATABASE_URL;
  });

  it('não inicia workers quando NEXT_PHASE=phase-production-build (next build)', async () => {
    process.env.NEXT_PHASE = 'phase-production-build';
    await importLayout();
    expect(startWhatsapp).not.toHaveBeenCalled();
    expect(startAsaasRecovery).not.toHaveBeenCalled();
    expect(startAsaasOutbox).not.toHaveBeenCalled();
  });

  it('inicia workers quando não está em build (processo de servidor)', async () => {
    delete process.env.NEXT_PHASE;
    await importLayout();
    expect(startWhatsapp).toHaveBeenCalledTimes(1);
    expect(startAsaasRecovery).toHaveBeenCalledTimes(1);
    expect(startAsaasOutbox).toHaveBeenCalledTimes(1);
  });
});
