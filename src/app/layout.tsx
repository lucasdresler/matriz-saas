import { Suspense } from "react";
import type { Metadata } from "next";
import RootLayoutClient from "./RootLayoutClient";
import { startWhatsappRecoveryScheduler } from "@/lib/workers/whatsapp-recovery-worker";
import { startAsaasRecoveryScheduler } from "@/lib/workers/asaas-recovery-worker";
import { startAsaasOutboxScheduler } from "@/lib/workers/asaas-outbox-worker";
import "./globals.css";

/**
 * Inicializa os trabalhadores operacionais apenas em tempo de execução do
 * servidor (Next.js standalone / `next start`).
 *
 * W-2: não inicia nenhum worker durante `next build`. O Next.js define
 * `NEXT_PHASE = 'phase-production-build'` durante a construção, de modo que
 * os módulos do lado do servidor podem ser importados para análise/pré-render
 * sem configurar timers, ouvintes de sinal nem abrir conexões de banco em um
 * processo efêmero. A inicialização é preservada no processo de servidor
 * apropriado (produção/homologação/desenvolvimento).
 *
 * Cada trabalhador é idempotente (flag `started`) e não depende da chegada
 * de novos webhooks.
 */
if (typeof process !== 'undefined' && process.env.NEXT_PHASE !== 'phase-production-build') {
  startWhatsappRecoveryScheduler();
  startAsaasRecoveryScheduler();
  startAsaasOutboxScheduler();
}

export const metadata: Metadata = {
  title: "Agillex Hub | Engenharia de Soluções Digitais & Atendimento IA",
  description: "Tecnologia que trabalha para as pessoas. Plataforma multi-tenant com Agentes de Atendimento IA, CRM Kanban e Integração WhatsApp.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="pt-BR">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800;900&family=JetBrains+Mono:wght@400;500;600;700&family=Orbitron:ital,wght@0,700;0,800;0,900;1,700;1,800;1,900&display=swap" rel="stylesheet" />
      </head>
      <body>
        <Suspense fallback={null}>
          <RootLayoutClient>{children}</RootLayoutClient>
        </Suspense>
      </body>
    </html>
  );
}
