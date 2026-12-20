# Etapa 49 — Validação integrada local do AllLogic Partners

Data: 17/12/2026
Estado: validação local concluída; homologação externa continua pendente.

## Callback HTTP PHP — PHP 7.4

Ambiente descartável com cópias dos arquivos PHP necessários, SQLite temporário e servidor embutido PHP. Execução em contêiner `php:7.4-cli` com `--network none`, apenas loopback e segredo fictício exclusivo do teste.

Casos aprovados (8/8): HMAC válido converte lead aceito/protegido; reentrega do mesmo pagamento é idempotente; outro pagamento não reconverte lead convertido; assinatura inválida retorna 401; timestamp fora da janela de cinco minutos retorna 401; afiliado divergente retorna 409; schema não suportado retorna 400; método diferente de POST retorna 405. Banco, segredo e arquivos de teste foram descartáveis e removidos ao final.

## Regressão PHP

Executada em contêineres isolados e sem rede:
- PHP 7.4: 19 verificações de domínio PASS; lint dos quatro arquivos `affiliate-lead-conversion.php`, `affiliate-lead-attribution.php`, `partners-leads.php` e `process-partner-lead-notifications.php` PASS.
- PHP 8.4: 19 verificações de domínio PASS; os mesmos quatro lints PASS.

## PostgreSQL — migration e recuperação de claims

PostgreSQL 17 descartável (`postgres:17-alpine`), sem rede externa e com dados em tmpfs. Criada tabela mínima de eventos e aplicadas `20261120_asaas_outbox_recovery.sql` e `20261217_asaas_outbox_stale_claim_recovery.sql`.

Assertions SQL aprovadas: claim `processing` com 31 minutos, `attempts=2/max_attempts=5` retorna a `pending` e limpa `claimed_at`; claim com `attempts=5/max_attempts=5` passa a `failed`. Índice parcial `idx_asaas_webhook_outbox_processing_claimed` confirmado. Contêiner descartável removido.

## Hub e build

- Vitest focado: 71/71 PASS (outbox, worker, webhook Asaas, atribuição).
- Regressão completa: 331 PASS, 7 SKIP; 38 arquivos de teste passaram e 2 arquivos foram ignorados por dependerem de homologação externa. Os testes de homologação Asaas foram pulados porque `HOMOLOGACAO_DATABASE_URL` não está configurada; os E2E de Evolution/WHM também permanecem condicionais.
- `npx tsc --noEmit`: aprovado.
- Build Next.js: exit code 0. Avisos `NEXT_PRERENDER_INTERRUPTED` em `/api/agenda/overview` e `/api/checkout/status` não impediram a conclusão; ambas foram reconhecidas como rotas dinâmicas.
- `git diff --check`: aprovado nos dois repositórios.

## Limites e riscos

- Testes locais não equivalem à homologação em VPS, DNS, HTTPS, cPanel, cron ou serviço de e-mail real.
- O callback valida `eventId`, mas não o persiste como recibo independente. A idempotência da conversão usa `asaas-payment:<paymentId>`. Se for necessária auditoria por evento Asaas individual, criar recibos/eventos com política de retenção.
- `mail()` permanece at-least-once: interrupção após aceitação pelo MTA e antes de marcar `sent` pode causar reenvio.
- O outbox Hub também é at-least-once; receptores idempotentes e conciliação continuam necessários.
- P11-07 parcial até configuração HMAC real em homologação, migration no banco isolado, teste E2E com pagamento sandbox, cron e entrega de e-mail.

## Segurança operacional

Nenhuma migration aplicada a banco existente. Nenhum contêiner existente parado/reiniciado. Nenhum segredo real lido/alterado. Sem commit, push ou deploy.
