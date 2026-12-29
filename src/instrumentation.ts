/**
 * Hook padrão do Next.js (App Router) executado no boot do servidor Node.js.
 *
 * Garante que os schedulers de recuperação WhatsApp, recuperação Asaas e
 * transactional outbox (que também inicia o worker de módulos/régua) iniciem
 * automaticamente mesmo antes da primeira requisição SSR em `layout.tsx`.
 * Cada scheduler possui guarda idempotente (`started`).
 */
export async function register() {
  if (
    typeof process === 'undefined' ||
    process.env.NEXT_RUNTIME !== 'nodejs' ||
    process.env.NEXT_PHASE === 'phase-production-build'
  ) {
    return;
  }

  const [
    { startWhatsappRecoveryScheduler },
    { startAsaasRecoveryScheduler },
    { startAsaasOutboxScheduler },
  ] = await Promise.all([
    import('@/lib/workers/whatsapp-recovery-worker'),
    import('@/lib/workers/asaas-recovery-worker'),
    import('@/lib/workers/asaas-outbox-worker'),
  ]);

  startWhatsappRecoveryScheduler();
  startAsaasRecoveryScheduler();
  startAsaasOutboxScheduler();
}
