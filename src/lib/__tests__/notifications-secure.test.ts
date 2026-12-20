import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const ABS_NOTIF = '@/lib/notifications.ts';

const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  vi.resetModules();
  savedEnv.EVOLUTION_API_KEY = process.env.EVOLUTION_API_KEY;
  savedEnv.EVOLUTION_API_URL = process.env.EVOLUTION_API_URL;
  savedEnv.NEXT_PUBLIC_EVOLUTION_API_URL = process.env.NEXT_PUBLIC_EVOLUTION_API_URL;
  savedEnv.EVOLUTION_INSTANCE_NAME = process.env.EVOLUTION_INSTANCE_NAME;
  savedEnv.OPERATIONAL_WHATSAPP = process.env.OPERATIONAL_WHATSAPP;

  process.env.EVOLUTION_API_KEY = 'test-evolution-key';
  delete process.env.EVOLUTION_API_URL;
  delete process.env.NEXT_PUBLIC_EVOLUTION_API_URL;
  delete process.env.EVOLUTION_INSTANCE_NAME;
  delete process.env.OPERATIONAL_WHATSAPP;
});

afterEach(() => {
  vi.resetModules();
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  savedEnv.EVOLUTION_API_KEY = undefined;
  savedEnv.EVOLUTION_API_URL = undefined;
  savedEnv.NEXT_PUBLIC_EVOLUTION_API_URL = undefined;
  savedEnv.EVOLUTION_INSTANCE_NAME = undefined;
  savedEnv.OPERATIONAL_WHATSAPP = undefined;
});

describe('NotificationService — falha segura sem simulação de sucesso', () => {
  it('não constrói com EVOLUTION_API_KEY no valor default (rejeita fallback inseguro)', async () => {
    process.env.EVOLUTION_API_KEY = 'MatrizSuperSecretApiKey2026';
    let threw = false;
    try {
      await import(ABS_NOTIF);
    } catch (e: any) {
      threw = true;
      expect(e.message).toMatch(/EVOLUTION_API_KEY/);
    }
    expect(threw).toBe(true);
  });

  it('sendWhatsAppText retorna false quando a URL da Evolution não está configurada (indisponível, não simula sucesso)', async () => {
    const { NotificationService } = await import(ABS_NOTIF);
    const svc = new NotificationService();
    const resultado = await svc.sendWhatsAppText('5511900000000', 'qualquer texto');
    expect(resultado).toBe(false);
  });

  it('sendWhatsAppText retorna false quando o telefone não é informado', async () => {
    process.env.EVOLUTION_API_URL = 'https://evolution.example.com';
    const { NotificationService } = await import(ABS_NOTIF);
    const svc = new NotificationService();
    const resultado = await svc.sendWhatsAppText('', 'texto');
    expect(resultado).toBe(false);
  });
});
