# Etapa 44 — Conversão automática de leads manuais

Data: 17/12/2026  
Estado: implementada localmente; não homologada nem ativada.

## Objetivo

Quando um lead manual aceito gera uma contratação efetivamente liquidada no Agillex Hub, o Hub avisa o AllLogic Partners e o protocolo ALP passa para converted.

## Fluxo implementado

1. O resolver HMAC de atribuição recebe identidade do prospect e devolve código, origem e protocolo apenas quando a origem efetiva é manual_lead.
2. O checkout direto (cartão, PIX e boleto) e o upgrade de trial passam o protocolo ao registro da referência de pagamento/assinatura.
3. affiliate_payment_refs.manual_lead_protocol mantém o vínculo com a referência Asaas; o protocolo não é inferido posteriormente por e-mail/telefone.
4. O webhook consulta a referência persistida. Somente PAYMENT_RECEIVED agenda affiliate_lead_conversion.
5. O Transactional Outbox usa chave idempotente estável por protocolo.
6. O worker envia payload mínimo assinado por HMAC-SHA256 para o endpoint PHP.
7. O endpoint valida método, timestamp, assinatura, formato de protocolo, referência Asaas e correspondência entre código e afiliado.
8. A transição accepted → converted é auditada. Reentrega com a mesma referência de pagamento retorna sucesso idempotente.

## Limites e garantias

- PAYMENT_CREATED e PAYMENT_CONFIRMED não convertem o lead.
- Um clique anterior válido continua prevalecendo e não carrega protocolo manual.
- O callback não cria comissão, não altera o ledger e não dispara Pix.
- Nenhum dado pessoal é transportado no callback.
- Falha de URL/segredo mantém o efeito no outbox para retry; não é convertido em sucesso silencioso.
- Leads existentes sem manual_lead_protocol permanecem no fluxo manual legado; não há backfill automático.

## Arquivos principais

Hub:
- src/lib/affiliate-referral.ts
- src/app/api/checkout/route.ts
- src/app/api/checkout/upgrade/route.ts
- src/app/api/webhooks/asaas/route.ts
- src/lib/workers/asaas-outbox-worker.ts
- src/lib/asaas-outbox.ts
- supabase/migrations/20261217_alllogic_partners_manual_lead_conversion.sql
- supabase/schema.sql
- src/lib/__tests__/affiliate-referral.test.ts
- src/lib/__tests__/asaas-webhook.test.ts
- src/lib/__tests__/asaas-outbox-worker.test.ts

Site:
- public/api/affiliate-lead-conversion.php
- public/api/partners-leads.php
- scripts/tests/partners-leads-test.php

## Configuração necessária para homologação

No Hub, somente em ambiente isolado:

ALLLOGIC_PARTNERS_LEAD_CONVERSION_URL=https://alllogiconline.com.br/api/affiliate-lead-conversion.php

Reutiliza ALLLOGIC_PARTNERS_WEBHOOK_SECRET, configurado fora do webroot no Site. Não registrar o segredo em .env.example, Git, logs ou documentação.

Aplicar a migration em banco de homologação isolado antes de executar o checkout de teste. Não aplicar em produção nesta etapa.

## Validações

- Hub: 330 testes PASS, 7 SKIP.
- TypeScript: aprovado.
- Build Next.js: aprovado; mensagens NEXT_PRERENDER_INTERRUPTED são avisos dinâmicos já conhecidos, build encerra com código 0.
- Testes focados Hub para atribuição, webhook e worker: 62/62 PASS.
- PHP 7.4: lint do endpoint aprovado; 19 testes de domínio e 5 verificações de migration PASS.
- git diff --check: aprovado.

## Backup e rollback

Backup pré-alteração:
/home/dresler/AllLogic/Site/backups/etapa43-conversao-lead-20261217-215730

Checkpoint pós-implementação:
/home/dresler/AllLogic/Site/backups/etapa44-lead-conversion-recovery-20261217

Rollback local: restaurar os arquivos a partir do backup pré-alteração. A migration é aditiva; em eventual rollback de código, manter a coluna e o índice, sem DROP, para preservar dados. Se uma homologação já tiver criado itens de outbox, mantê-los para análise e não apagá-los automaticamente.

## Pendências antes de concluir P11-07

- Configurar URL e segredo em homologação isolada.
- Aplicar migration somente no banco de homologação.
- Testar ponta a ponta com um lead de teste aceito e pagamento sandbox liquidado.
- Confirmar callback, reentrega idempotente, falha/retry e conciliação do protocolo.
- Notificações transacionais e calendário de São Paulo capital foram implementados localmente nas Etapas 45–47; cron, entrega real de e-mail e homologação integrada continuam pendentes.
- A Etapa 48 adicionou timeout HTTP de 10 segundos aos callbacks Partners.
- Não ativar comercialmente antes da homologação ponta a ponta.

Sem webhook real, alteração de banco remoto, commit, push, deploy ou restart. PHP não foi reexecutado na revisão atual porque o binário não está disponível no dispositivo remoto.
