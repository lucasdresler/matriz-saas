# Etapa 48 — Resiliência HTTP do callback AllLogic Partners

Data: 17/12/2026  
Estado: implementada e validada localmente; homologação externa pendente.

## Achado

A revisão da Etapa 44 confirmou validação do payload, restrição HTTPS/domínio institucional, assinatura HMAC-SHA256, janela temporal de cinco minutos no receptor, chave idempotente no outbox e transição condicional do lead `accepted` para `converted`. Foi identificado que as chamadas HTTP do worker para os endpoints Partners não tinham timeout explícito. Uma conexão remota sem resposta poderia manter uma execução do worker bloqueada por tempo indeterminado.

## Correção local

- Definido limite de 10 segundos para chamadas HTTP do worker aos endpoints de conversão de leads e de eventos financeiros Partners.
- Aplicado `AbortSignal.timeout(10_000)` às duas chamadas.
- Timeout/falha de rede segue o fluxo de falha do outbox, sem marcar o efeito como `done`; o worker registra categoria genérica e mantém a política existente de retry/falha permanente.
- O outbox agora recupera claims em `processing` abandonados há mais de 30 minutos. Se `attempts >= max_attempts`, encerra em `failed`; caso contrário, retorna a `pending` para nova reivindicação.
- Criado índice parcial por `(status, claimed_at)` e migration aditiva `supabase/migrations/20261217_asaas_outbox_stale_claim_recovery.sql`; `ensureTables()` também cria o índice de forma idempotente. A migration ainda não foi aplicada em banco algum.
- Testes do worker verificam que ambas as chamadas recebem um `AbortSignal` ativo; testes do outbox verificam recuperação de claims e encerramento ao atingir o limite.
- Nenhum payload, segredo, regra financeira ou estado de produção foi alterado.

## Testes e verificações

- Testes focados finais (outbox, worker, webhook Asaas e resolver de atribuição): 71/71 PASS.
- Bateria focada anterior à alteração: 62/62 PASS (worker, webhook Asaas e resolver de atribuição).
- `npx tsc --noEmit`: aprovado após a alteração.
- `git diff --check`: aprovado após a alteração.
- Regressão PHP repetida em contêineres isolados: PHP 7.4 e 8.4, 19/19 verificações de domínio em cada versão; quatro arquivos PHP lintados em ambas.
- Callback HTTP exercitado em PHP 7.4 com banco SQLite temporário e rede Docker desabilitada: 8/8 casos PASS (HMAC, timestamp, replay, referência divergente, afiliado divergente, schema e método).
- Migrations do outbox aplicadas em PostgreSQL 17 descartável e assertions de recuperação de claims aprovadas.

## Backup e rollback

Backups pré-alteração:
- Timeout HTTP: `backups/etapa48-pre-timeout-partners-20261217-221841`
- Recuperação do outbox: `backups/etapa49-pre-outbox-recovery-20261217-222003`

Backup da documentação antes da atualização:
registrado em `backups/etapa48-pre-documentacao-*` no Hub.

Rollback local: restaurar os arquivos do worker, outbox, rota, testes e migration a partir do backup pré-recuperação. Se a migration vier a ser aplicada em homologação, manter a coluna/índice aditivo durante rollback do código; não remover registros `processing` sem reconciliação.

## Limites operacionais

Não houve chamada real aos endpoints Partners, uso de credenciais, migration remota, acesso a banco remoto, envio de e-mail, cron, commit, push, deploy ou restart. A homologação E2E continua pendente de ambiente isolado e configuração HMAC. Ver `ETAPA-49-VALIDACAO-INTEGRADA-LOCAL-PARTNERS.md` para os resultados das validações locais PHP e PostgreSQL. A recuperação de claims é at-least-once: se um efeito externo tiver sido executado antes da queda, mas o `done` não tiver sido persistido, a retomada pode repetir o efeito. A idempotência do receptor e reconciliação continuam necessárias; não há garantia exactly-once.
