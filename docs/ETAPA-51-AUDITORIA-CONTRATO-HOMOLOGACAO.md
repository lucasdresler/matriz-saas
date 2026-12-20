# Etapa 51 — Auditoria do contrato de homologação e saneamento local

**Data:** 18/12/2026  
**Projeto:** AllLogic Partners / Agillex Hub  
**Escopo:** execução local exclusivamente.

## 1. Objetivo

Revisar a coerência entre as variáveis usadas pelo Hub, o Docker Compose, o template de ambiente, a ponte HMAC de leads e os testes condicionais de homologação, sem ativar integrações externas.

## 2. Achados e correções

### 2.1 Template .env.example

O template continha campos de segredo com valores não apropriados para exemplo; pelo menos um correspondia a valor de arquivo privado. Também havia URLs Partners que não eram destinos seguros de template. O conteúdo nunca foi reproduzido na saída.

Correção:
- 12 campos de segredo substituídos por marcadores `replace-with-...`;
- URL do webhook financeiro e URL de lookup substituídas por hosts `.invalid`;
- URL de conversão mantida vazia como configuração opcional;
- modo alterado de 0666 para 0644.

Os arquivos privados `.env` e `.env.homologacao` permaneceram byte a byte inalterados, em modo 0600 e ignorados pelo Git. O backup original ficou em diretório local privado, fora do repositório, com hash verificado e rollback testado.

### 2.2 Encaminhamento de variáveis no Compose

O código já consumia `ALLLOGIC_PARTNERS_LEAD_LOOKUP_URL` e `ALLLOGIC_PARTNERS_LEAD_CONVERSION_URL`, mas o serviço `matriz-saas` não as encaminhava. As duas referências foram adicionadas ao bloco `environment` do `docker-compose.yml`; o teste `compose-credentials.test.ts` passou a exigir as quatro variáveis Partners.

### 2.3 Ponte opcional de leads e segredo compartilhado

O segredo `ALLLOGIC_PARTNERS_WEBHOOK_SECRET` também é usado pelo webhook financeiro e pela conversão de leads. A lógica anterior bloqueava o checkout quando o segredo existia, mas a URL opcional de lookup não estava configurada.

Correção em `src/lib/affiliate-referral.ts`:
- sem `ALLLOGIC_PARTNERS_LEAD_LOOKUP_URL`: preserva atribuição atual e não chama a ponte;
- com URL e sem segredo: falha fechada;
- com URL e segredo: mantém validação HTTPS/domínio, HMAC e resposta do Partners.

Dois testes novos cobrem esses comportamentos.

### 2.4 Testes condicionais do webhook Asaas

Dois testes de integração imprimiam “pulando teste” e retornavam normalmente quando `HOMOLOGACAO_DATABASE_URL` não existia, sendo contabilizados como PASS apesar de não executar a integração.

Agora usam `it.skipIf` e só aceitam bancos cujo nome seja `homologacao_db` ou comece por `homologacao_db_`. O harness também restaura as variáveis de ambiente e não troca `DATABASE_URL` por uma URL que não passe pela guarda.

## 3. Estado de configuração local

| Item | Estado |
|---|---|
| `.env` | modo 0600, Git-ignore; sem flag financeira |
| `.env.homologacao` | modo 0600, Git-ignore; Asaas Sandbox e webhook Partners configurados localmente |
| `ALLLOGIC_PARTNERS_WEBHOOK_URL` | host local classificado como subdomínio de homologação |
| `ALLLOGIC_PARTNERS_WEBHOOK_SECRET` | presente localmente; igualdade remota não revalidada nesta etapa |
| `ALLLOGIC_PARTNERS_LEAD_LOOKUP_URL` | ausente |
| `ALLLOGIC_PARTNERS_LEAD_CONVERSION_URL` | ausente |
| `HOMOLOGACAO_DATABASE_URL` | ausente |
| `HOMOLOGACAO_E2E` / `HOMOL_EVOLUTION_API_KEY` | ausentes |
| `PARTNERS_FINANCIAL_V2_ENABLED` | ausente em todos os arquivos de ambiente locais |
| Container local `matriz-saas` | não encontrado; nenhum serviço foi iniciado/recriado |

A presença local de URL e segredo não prova DNS, TLS, disponibilidade do receptor ou igualdade do HMAC com o cPanel.

## 4. Validação

- Vitest completo: **334 PASS / 9 SKIP**.
- 9 SKIP: 5 Evolution E2E, 2 integração Asaas dependente de banco e 2 WHM read-only.
- TypeScript `npx tsc --noEmit`: PASS.
- Compose com `.env.example`: PASS.
- Compose com `.env.homologacao`: PASS.
- `git diff --check`: PASS.
- Testes direcionados de atribuição/Compose: 26/26 PASS.
- Teste isolado do harness Asaas: 2/2 SKIP corretamente sem banco de homologação.

## 5. Divergência documental externa

A seção 9 do `ALLLOGIC-PARTNERS-DEPLOY-RUNBOOK.md` registra DNS/TLS, API e configuração privada publicados. O checklist de credenciais e o estado consolidado possuem registros que indicam DNS/segredos/endpoints pendentes. A auditoria atual não acessou DNS, cPanel, Asaas ou banco remoto. Portanto, o estado externo é tratado como **não revalidado**, e os registros anteriores devem ser confirmados por leitura antes de qualquer transação.

## 6. Backups e rollback

Backups locais externos ao repositório, com hashes verificados e restauração simulada:

- `~/.alllogic-partners-backups/20261218T014953Z-env-example-sanitize`
- `~/.alllogic-partners-backups/20261218T015047Z-compose-partners-env`
- `~/.alllogic-partners-backups/20261218T015152Z-env-example-test`
- `~/.alllogic-partners-backups/20261218T015325Z-optional-lead-bridge`
- `~/.alllogic-partners-backups/20261218T015455Z-honologation-test-skip`
- `~/.alllogic-partners-backups/20261218T015604Z-etapa51-docs`

## 7. Limites respeitados

Não houve ativação de `PARTNERS_FINANCIAL_V2_ENABLED`, chamada ao Asaas, webhook real, migration remota, acesso de escrita ao cPanel, alteração de banco remoto, cron, e-mail real, restart, deploy, commit ou push.


## 8. Saneamento adicional de segredos locais e revisão do histórico

A varredura comparou valores privados dos arquivos `.env` e `.env.homologacao` com o worktree sem exibir os valores. Foram encontrados 12 arquivos não rastreados com ocorrências de credenciais atuais: 10 documentos e 2 fixtures de teste. As ocorrências foram removidas ou substituídas por dados sintéticos. A verificação posterior confirmou zero ocorrências desses valores em arquivos não-`.env`; os dois arquivos privados permaneceram byte a byte inalterados. Os valores atuais não foram encontrados no histórico Git.

Um fixture hexadecimal antigo, diferente das credenciais atuais, foi encontrado no teste de Compose e em três commits históricos (`b930d2e`, `ab79844`, `de56ffc`), em `docker-compose.yml` e `src/app/api/webhooks/whatsapp/route.ts`. O literal foi removido do teste atual e substituído por uma verificação genérica de padrões; o histórico não foi reescrito. A chave Evolution atual no ambiente local é diferente. A validade da chave antiga no serviço externo não foi verificada; se ainda estiver ativa, deve ser rotacionada em etapa externa autorizada.

A validação final, após esse saneamento, permaneceu:
- Vitest: **334 PASS / 9 SKIP**;
- TypeScript: PASS;
- Build Next.js: PASS;
- Compose com os dois arquivos de ambiente: PASS;
- `git diff --check`: PASS.



## 9. Backups adicionais do saneamento de segredos

- Documentos e fixtures com valores privados: `~/.alllogic-partners-backups/20261218T015935Z-redact-private-values-from-docs` (12 arquivos; diretório privado 0700; manifesto com hashes; 12 rollbacks testados).
- Remoção do fixture histórico do teste de Compose: `~/.alllogic-partners-backups/20261218T015729Z-remove-historical-key-fixture`.
- Ajuste final do fixture WHM: `~/.alllogic-partners-backups/20261218T020031Z-whm-fixture-placeholder-v2`.
- Atualização documental final: `~/.alllogic-partners-backups/20261218T020127Z-etapa51-security-docs`.

Os diretórios de backup permanecem fora dos repositórios, com permissão privada. Não copiar backups para o pacote de release nem para o Git.
