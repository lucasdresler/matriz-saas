/**
 * Coordenador compartilhado de encerramento gracioso para workers em processo único.
 *
 * Evita que múltiplos workers registrem handlers independentes que chamam
 * `process.exit(0)` no primeiro worker finalizado, interrompendo os demais
 * antes do dreno de transações em andamento.
 */

type StopHook = () => Promise<void>;

const registeredWorkers = new Map<string, StopHook>();
let signalListener: (() => void) | null = null;
let shutdownInFlight: Promise<void> | null = null;

async function handleShutdownSignal(): Promise<void> {
  if (shutdownInFlight) {
    await shutdownInFlight;
    return;
  }

  shutdownInFlight = (async () => {
    const entries = Array.from(registeredWorkers.entries());
    await Promise.allSettled(
      entries.map(async ([, stopFn]) => {
        await stopFn();
      })
    );
    cleanupListeners();
    process.exit(0);
  })();

  await shutdownInFlight;
}

function cleanupListeners(): void {
  if (signalListener) {
    process.off('SIGTERM', signalListener);
    process.off('SIGINT', signalListener);
    signalListener = null;
  }
}

export function registerWorkerShutdown(name: string, stopFn: StopHook): void {
  registeredWorkers.set(name, stopFn);
  if (!signalListener) {
    signalListener = () => {
      void handleShutdownSignal();
    };
    process.on('SIGTERM', signalListener);
    process.on('SIGINT', signalListener);
  }
}

export function unregisterWorkerShutdown(name: string): void {
  registeredWorkers.delete(name);
  if (registeredWorkers.size === 0) {
    cleanupListeners();
    shutdownInFlight = null;
  }
}
