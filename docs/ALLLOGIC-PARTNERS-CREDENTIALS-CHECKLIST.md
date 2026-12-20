# AllLogic Partners — checklist de credenciais e ativação da homologação

**Estado:** preparação local; não executar ativação sem concluir as dependências externas.  
**Última revisão:** 2026-12-17.

Este documento separa os segredos por finalidade e registra a sequência necessária para habilitar o envio de eventos do Agillex Hub ao receptor PHP do AllLogic Partners.

## 1. Segredos distintos

| Variável / configuração | Onde fica | Finalidade | Regra |
|---|---|---|---|
| `ASAAS_API_KEY` | Ambiente do Hub | Autenticação nas APIs Asaas | Usar somente chave Sandbox durante homologação. |
| `ASAAS_WEBHOOK_TOKEN` | Hub e configuração do webhook no Asaas Sandbox | Autenticar chamadas recebidas do Asaas | Token próprio; não reutilizar a chave da API nem o segredo HMAC. |
| `ALLLOGIC_PARTNERS_WEBHOOK_SECRET` | Ambiente do Hub | Assinar eventos enviados ao site | Segredo aleatório exclusivo, compartilhado com o receptor PHP. |
| `webhook_secret` | `/home2/alllogiconline/partners-config.php` no cPanel | Validar assinatura HMAC no receptor PHP | Deve ser exatamente o mesmo valor de `ALLLOGIC_PARTNERS_WEBHOOK_SECRET`. |
| `ALLLOGIC_PARTNERS_WEBHOOK_URL` | Ambiente do Hub | Destino dos eventos | URL HTTPS do endpoint PHP publicado no ambiente de homologação. |

Não reutilizar tokens entre essas finalidades. Não gravar valores reais em arquivos versionados, documentação, tickets ou logs.

## 2. Preparação dos valores

Gerar os dois tokens independentes em terminal confiável, sem enviar a saída ao chat ou registrá-la em histórico compartilhado:

```bash
openssl rand -hex 32
openssl rand -hex 32
```

- Primeiro valor: `ASAAS_WEBHOOK_TOKEN`.
- Segundo valor: segredo HMAC compartilhado entre Hub e cPanel.
- A chave `ASAAS_API_KEY` é obtida no painel Asaas Sandbox; não é gerada localmente.

O arquivo privado do cPanel deve permanecer fora de `public_html`, com permissões restritas. O template `Site/scripts/partners-config.example.php` é apenas referência e não deve ser publicado como configuração funcional.

## 3. Configuração do Hub

No arquivo de ambiente privado usado pelo processo/container de homologação, configurar:

```dotenv
ASAAS_ENVIRONMENT=sandbox
ASAAS_API_KEY='<chave Sandbox fornecida pelo Asaas>'
ASAAS_WEBHOOK_TOKEN='<token exclusivo do webhook Asaas>'
ALLLOGIC_PARTNERS_WEBHOOK_URL='https://partners-homologacao.alllogiconline.com.br/api/affiliate-event.php'
ALLLOGIC_PARTNERS_WEBHOOK_SECRET='<segredo HMAC compartilhado>'
```

O hostname `partners-homologacao.alllogiconline.com.br` é uma proposta de nome, não uma confirmação de DNS ou publicação. Criar e validar o subdomínio antes de configurar a URL. O worker aceita HTTPS somente no domínio raiz `alllogiconline.com.br` ou em seus subdomínios. Os valores entre `<...>` são marcadores, não valores válidos. Substituí-los somente no arquivo privado apropriado. Para valores que contenham `$`, usar aspas simples no arquivo dotenv para impedir interpolação pelo Docker Compose. Confirmar permissões restritas (`0600`) e exclusão do Git.

O Compose de produção declara as duas variáveis `ALLLOGIC_PARTNERS_*` no serviço `matriz-saas`; isso não equivale a ativar a integração. Antes de recriar qualquer container, validar que o processo recebe os valores corretos, sem imprimir a configuração resolvida em terminal ou logs.

## 4. Configuração privada do cPanel

Criar `/home2/alllogiconline/partners-config.php` fora da raiz pública, usando o template local como referência:

```php
<?php
return [
    'webhook_secret' => '<exatamente o mesmo segredo HMAC do Hub>',
    'admin_password_hash' => '<hash da senha administrativa, se ainda não configurado>',
];
```

O receptor valida `X-AllLogic-Timestamp` e `X-AllLogic-Signature`, com HMAC-SHA256 sobre `timestamp + "." + corpo bruto`, e rejeita timestamps fora da janela de 300 segundos. Não alterar esse contrato unilateralmente.

## 5. Configuração do Asaas Sandbox

1. Criar um webhook exclusivo para o ambiente Sandbox.
2. Apontar somente para o endpoint de webhook do Hub publicado em homologação (não confundir com o receptor de afiliados no site institucional).
3. Configurar o token exatamente igual a `ASAAS_WEBHOOK_TOKEN` no ambiente do Hub.
4. Selecionar os eventos previstos na documentação de integração Asaas do Hub.
5. Não criar cobranças nem assinaturas até confirmar que o endpoint e o processamento estão operacionais.

## 6. Ordem de ativação e testes

1. Confirmar publicação do receptor PHP e criação da configuração privada no cPanel de homologação.
2. Confirmar que a URL do receptor é HTTPS e responde no ambiente correto.
3. Configurar os segredos nos dois lados e validar igualdade do HMAC sem revelar os valores.
4. Validar a configuração resolvida do Compose sem imprimir variáveis secretas.
5. Em janela autorizada, atualizar/recriar somente o serviço de homologação necessário e confirmar variáveis dentro do processo.
6. Executar um evento sintético autenticado e verificar recebimento/idempotência no receptor.
7. Configurar e validar o webhook Asaas Sandbox.
8. Só então executar ciclo financeiro Sandbox: pagamento inicial, renovação, trial, upgrade, duplicidade, retries e estorno integral.
9. Homologar fechamento e baixa Pix separadamente.

## 7. Critérios de bloqueio

Não avançar para transações financeiras se qualquer item abaixo estiver pendente:

- URL de homologação não confirmada ou apontando para produção.
- `ASAAS_WEBHOOK_TOKEN` ausente, placeholder ou divergente do painel Asaas Sandbox.
- Segredo HMAC ausente ou diferente entre Hub e cPanel.
- Arquivo privado do cPanel dentro da raiz pública.
- Configuração Compose com variável ausente, vazia ou interpolada incorretamente.
- Endpoint PHP sem teste HTTP autenticado e confirmação de idempotência.

## 8. Estado desta revisão

- `.env` e `.env.homologacao` permanecem ignorados pelo Git e com permissão `0600`.
- A linha `ASAAS_API_KEY` do `.env` foi colocada entre aspas simples, preservando o valor, para evitar que o `$` contido na chave seja interpretado como interpolação pelo Compose.
- `docker compose -f docker-compose.yml config --quiet` e `docker compose --env-file .env.homologacao -f docker-compose.homologacao.yml config --quiet` concluíram sem avisos nesta estação.
- A configuração do Compose foi apenas validada; nenhum container foi criado, reiniciado ou recriado.
- A URL e o segredo HMAC do AllLogic Partners continuam ausentes do ambiente local; o token do webhook Asaas permanece pendente de configuração.
- Consulta DNS local de `partners-homologacao.alllogiconline.com.br` não retornou endereço nesta revisão (17/12/2026); o subdomínio ainda não está confirmado/publicado.
- Nenhum webhook, cliente, cobrança ou assinatura foi criado no Asaas. Nenhuma alteração foi feita no cPanel, no banco original ou em produção.

## 9. Leads manuais — lookup e conversão automática

A integração de leads manuais utiliza o mesmo segredo HMAC privado compartilhado entre Hub e receptor PHP, mas possui endpoints próprios. Para homologação, os dois endpoints devem apontar para a cópia isolada do site/Partners, nunca para o domínio de produção:

    ALLLOGIC_PARTNERS_LEAD_LOOKUP_URL='https://partners-homologacao.alllogiconline.com.br/api/affiliate-lead-attribution.php'
    ALLLOGIC_PARTNERS_LEAD_CONVERSION_URL='https://partners-homologacao.alllogiconline.com.br/api/affiliate-lead-conversion.php'
    ALLLOGIC_PARTNERS_WEBHOOK_SECRET='<segredo HMAC exclusivo da homologação>'

- A lookup é chamada durante checkout/upgrade para verificar lead manual aceito e protegido e preservar a precedência Last-Click.
- A conversão é enviada pelo Transactional Outbox somente após PAYMENT_RECEIVED; não converte em PAYMENT_CREATED ou PAYMENT_CONFIRMED.
- O receptor PHP de homologação deve ter a mesma chave em partners-config.php fora do webroot.
- A migration 20261217_alllogic_partners_manual_lead_conversion.sql deve ser aplicada somente no banco PostgreSQL isolado de homologação, após backup e confirmação do destino.
- O endpoint de produção https://alllogiconline.com.br/api/affiliate-lead-conversion.php não deve ser usado em testes.

## 10. Variáveis dos testes condicionais da Etapa 49

Os testes de integração que ficaram condicionais exigem:

- HOMOLOGACAO_DATABASE_URL: conexão exclusiva com banco cujo nome contenha homologacao_db; usada pelos testes de persistência Asaas e E2E.
- HOMOLOGACAO_E2E=1: habilita a suíte E2E da Evolution.
- HOMOL_EVOLUTION_API_KEY: chave da instância Evolution de homologação, com pelo menos 16 caracteres.
- Endpoint HTTPS fixado no teste: https://evolution-homologacao.alllogiconline.com.br.
- Instância esperada: agillex-homologacao, com estado desconectado (close), pois os cenários exercitam falha segura e não devem enviar mensagens.

A suíte Asaas contém dois cenários de integração (isolamento e persistência/idempotência). A suíte Evolution contém cinco cenários E2E, incluindo autenticação, estado desconectado, persistência e recuperação de outbox/webhook. O conjunto representa os sete cenários condicionais contabilizados como SKIP na regressão local. Não habilitar HOMOLOGACAO_E2E contra produção nem usar banco compartilhado com dados reais.

### Atualização de validação do callback de leads — Etapa 52

O endpoint de conversão passou a persistir eventId em recibo append-only e foi exercitado em HTTP isolado: primeiro evento, replay, novo evento para o mesmo pagamento, colisão entre protocolos e HMAC inválido. Antes da homologação, repetir esses cenários na cópia isolada do Partners e confirmar que a tabela SQLite affiliate_manual_lead_conversion_events é criada pelo bootstrap. Não executar contra produção.

### Limites HTTP dos endpoints Partners — Etapa 53

Confirmar que as chamadas do Hub mantêm Content-Type application/json. Lookup e conversão de leads aceitam até 16 KiB; eventos financeiros até 64 KiB. HTTP 413 indica payload acima do limite; HTTP 415 indica Content-Type incompatível. Os limites foram testados localmente, ainda sem homologação entre ambientes.


## 11. Atualização local — 18/12/2026

### Contrato de variáveis do Hub

O serviço `matriz-saas` no `docker-compose.yml` agora repassa quatro variáveis Partners:

- `ALLLOGIC_PARTNERS_WEBHOOK_URL`
- `ALLLOGIC_PARTNERS_WEBHOOK_SECRET`
- `ALLLOGIC_PARTNERS_LEAD_LOOKUP_URL`
- `ALLLOGIC_PARTNERS_LEAD_CONVERSION_URL`

As duas últimas foram acrescentadas porque o código de atribuição manual e o worker de conversão já as utilizam. A ausência de `LEAD_LOOKUP_URL` não pode bloquear o checkout quando o segredo compartilhado já existe para o webhook financeiro: nesse caso, o Hub preserva a atribuição atual. Se a URL de lookup estiver configurada sem o segredo HMAC, a integração falha fechada.

### Estado local das configurações

- `.env` e `.env.homologacao`: modo 0600 e ignorados pelo Git.
- `.env.example`: saneado; todos os campos de segredo usam marcadores `replace-with-...`, endpoints Partners usam `.invalid` e o arquivo está em modo 0644.
- `.env.homologacao` contém configuração Sandbox e a URL/segredo do webhook Partners de homologação; não contém `ALLLOGIC_PARTNERS_LEAD_LOOKUP_URL`, `ALLLOGIC_PARTNERS_LEAD_CONVERSION_URL` ou `HOMOLOGACAO_DATABASE_URL`.
- `PARTNERS_FINANCIAL_V2_ENABLED` está ausente dos arquivos de ambiente locais; portanto, a integração financeira v2 permanece desativada.
- A presença local de URL e segredo não comprova DNS, TLS, disponibilidade do endpoint nem igualdade atual do HMAC com o cPanel.

### Revalidação externa necessária

Os registros locais de homologação divergem: a seção 9 do runbook registra DNS/TLS, API e configuração privada publicados; a seção 8 deste checklist registra DNS não resolvido e configuração pendente. A auditoria desta atualização foi exclusivamente local e não confirmou o estado remoto. Antes de transações Sandbox ou ativação, revalidar em modo somente leitura DNS, TLS, endpoint, configuração privada, HMAC, banco isolado, webhook Asaas, cron e e-mail.



## 12. Saneamento adicional de segredos em documentação e fixtures — 18/12/2026

A varredura comparou valores privados dos arquivos `.env` e `.env.homologacao` com o worktree, sem exibir os valores. Foram encontradas 12 ocorrências distribuídas em 10 documentos locais e 2 arquivos de teste; todos os arquivos afetados eram não rastreados pelo Git.

- Documentos: valores substituídos por marcadores `[REDACTED:...] `.
- Testes: valores substituídos por fixtures sintéticas não reais.
- Verificação posterior: zero ocorrências dos valores privados atuais em arquivos não-`.env` do worktree.
- Os dois arquivos privados de ambiente permaneceram byte a byte inalterados.
- A busca exata dos valores privados atuais no histórico Git não encontrou commits correspondentes.

Um fixture hexadecimal antigo, diferente dos valores privados atuais, estava hardcoded em um teste e aparece em três commits históricos: `b930d2e`, `ab79844` e `de56ffc`. O valor foi removido do teste atual e substituído por uma verificação genérica de padrões. O histórico não foi reescrito. A chave atual do ambiente local é diferente; a validade externa da chave antiga não foi verificada. Se ela ainda estiver ativa no Evolution, deverá ser rotacionada no painel do serviço, em etapa autorizada separadamente.


## 13. Atualização operacional — 19/12/2026

- `.env.homologacao` contém agora `ALLLOGIC_PARTNERS_LEAD_LOOKUP_URL` e `ALLLOGIC_PARTNERS_LEAD_CONVERSION_URL`, apontando para `partners-homologacao.alllogiconline.com.br`.
- `ALLLOGIC_PARTNERS_WEBHOOK_URL` e `ALLLOGIC_PARTNERS_WEBHOOK_SECRET` permanecem configurados para homologação; a igualdade HMAC foi comprovada por chamada sintética válida ao endpoint de lookup (HTTP 200).
- Os dois endpoints de leads foram publicados no ambiente isolado e responderam conforme o contrato: assinatura inválida 401; lookup autenticado 200; conversão autenticada para protocolo inexistente 409.
- Compose de homologação validado com `config --quiet`; nenhum container foi iniciado/recriado.
- Na revisão inicial desta etapa, `HOMOLOGACAO_DATABASE_URL` ainda estava ausente e migrations/E2E não haviam sido executados. Estado atualizado posteriormente na seção 14: banco isolado iniciado, migrations aplicadas e teste integrado executado.
- `PARTNERS_FINANCIAL_V2_ENABLED` continua ausente; integração financeira segue desativada.
- Backup anterior da `.env.homologacao` foi preservado fora do repositório, com hash SHA-256 registrado no status do Site.

## 14. PostgreSQL de homologação — migrations e integração (19/12/2026)

- Container `homologacao-postgres` iniciado diretamente após conflito de nome com `docker compose`; o container preexistente não tinha labels Compose. Estado `running`, `pg_isready` aceitando conexões.
- Banco confirmado por conexão: `homologacao_db`, role `homol_admin`, PostgreSQL 16.16. O endereço do container é interno à rede Docker; testes locais usaram o IP interno sem publicar a porta no host.
- Backup pré-migration custom-format: `~/.alllogic-partners-release/20261219T213900Z-ui-corrections/db-backup/homologacao_db-before-partners.dump`; SHA-256 `50aae1cc192a63eed82d230a55cded3af3813b1c6ef42c26bae56f0b7c6f26b8`; catálogo de restauração validado.
- As 18 migrations SQL do Hub foram aplicadas em ordem, cada uma em transação isolada; verificação de segurança prévia não encontrou operações de exclusão destrutiva de tabelas/colunas ou truncamento.
- Confirmadas `agillex_checkout_intents`, `asaas_webhook_events`, `asaas_webhook_outbox`, `affiliate_payment_refs` e `affiliate_payment_installment_snapshots`.
- Teste integrado de webhook Asaas no banco `homologacao_db`: 2/2 PASS, incluindo persistência e idempotência. Suíte Vitest: 336 PASS / 7 SKIP; os 7 cenários E2E externos Evolution/WHM permaneceram desabilitados.
- `HOMOLOGACAO_DATABASE_URL` foi fornecida somente no ambiente do processo de teste, com hostname substituído pelo IP interno do container; nenhum segredo foi gravado em arquivo ou exibido.
- `PARTNERS_FINANCIAL_V2_ENABLED` permanece ausente. Não houve comunicação com Asaas, transação financeira ou alteração de produção.
- O hash administrativo do cPanel e a conta sintética de afiliado permanecem pendentes: a ferramenta bloqueou a operação de gravação antes de executá-la. O backup SQLite consistente pré-teste está em `/home2/alllogiconline/backups/partners-homologacao-before-synthetic-affiliate-20261219.sqlite`.
- Próxima etapa: resolver a configuração administrativa por procedimento autorizado no cPanel, criar a conta sintética sem disparar e-mail real e validar login dos dois painéis; só depois configurar cron e teste controlado de e-mail.

## Revalidação de produção — 20/12/2026

- O release foi reconciliado sobre o `origin/main` atual, sem force-push, e publicado na branch `release/hub-partners-20261220`.
- TypeScript passou; Vitest: 37 arquivos aprovados, 3 ignorados; 334 testes aprovados, 9 ignorados; build Docker de produção concluído.
- A VPS de produção do Hub é `136.248.113.145` (host `ofertaia`), container `matriz-saas`, hostname público já configurado como `hub.alllogiconline.com.br`. O container permaneceu intacto nesta etapa.
- Repositório remoto de produção em `/home/dresler/matriz-saas` está divergente e contém alterações locais em `docker-compose.yml` e arquivos de backup não rastreados. Não sincronizar via `git pull`, `reset` ou `deploy-vps.sh` sem reconciliação específica.
- `.env.production` no servidor está em modo `0600`. Não contém `AUTH_SECRET`, `SCHEDULER_DATABASE_URL` nem as variáveis `ALLLOGIC_PARTNERS_*`; contém as credenciais Asaas. O container atual recebe `DATABASE_URL` e `EVOLUTION_API_KEY` pelo Compose, não pelo `.env.production`.
- O release exige `AUTH_SECRET` e `SCHEDULER_DATABASE_URL` explícitos. A configuração atual depende de fallback de autenticação no código legado; substituir por segredo forte invalida sessões existentes. Preparar a configuração e comunicar a janela de reautenticação antes de recriar `matriz-saas`.
- `PARTNERS_FINANCIAL_V2_ENABLED` deve continuar ausente/false até a homologação ponta a ponta e ativação formal.
