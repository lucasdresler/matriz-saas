# AllLogic Partners — Resultado da homologação técnica local

**Data:** 2026-12-17  
**Projeto:** Agillex Hub  
**Escopo:** integração de atribuição de afiliados, checkout, webhook Asaas e persistência PostgreSQL.  
**Publicação:** não realizada. Sem commit, push ou deploy.

## 1. Isolamento e origem do banco

- O banco original `homologacao_db` foi consultado sem executar DDL/DML nele.
- Estado observado no banco original: 2 organizações, 2 usuários em `auth.users`, 10 tabelas `public`.
- A tabela `public.agillex_checkout_intents` não existe no banco original, embora documentos anteriores registrem que as migrations de checkout já estariam aplicadas. Isso é uma divergência real entre a documentação histórica e o estado atual do banco.
- Foi criado o clone `homologacao_db_alllogic_partners_test`, usando `CREATE DATABASE ... TEMPLATE homologacao_db`.
- Os dados de origem foram preservados no clone para referência; testes destrutivos foram executados somente no clone.

## 2. Preparação do clone

- A aplicação isolada do schema base revelou que o banco original também não continha todas as estruturas pressupostas pelo schema/migrations atuais.
- Foram aplicadas no clone as migrations-base versionadas de autenticação, checkout, agenda, eventos/outbox Asaas, credenciais n8n e Evolution API, na ordem documentada.
- O `schema.sql` contém referências a tabelas adicionais (`hosting_accounts`, entre outras) não presentes no conjunto de migrations-base acima; sua execução integral no clone parou ao alcançar uma dessas referências. Nenhuma operação foi executada no banco original.
- Após preparar as dependências necessárias, a migration `20261216_alllogic_partners_attribution.sql` foi aplicada duas vezes no clone.
- As duas execuções concluíram sem erro; colunas, tabela e índices foram reconhecidos como existentes na segunda execução (idempotência).

## 3. Testes executados

### PostgreSQL integrado — clone descartável

| Suíte | Resultado |
|---|---:|
| `asaas-outbox-integration.test.ts` | 7 aprovados |
| `multi-tenant.test.ts` | 4 aprovados |
| `checkout-integration.test.ts` | 4 aprovados |
| `auth-integration.test.ts` | 2 aprovados |
| **Total** | **17 aprovados / 0 falhas** |

Os testes foram serializados por arquivo para evitar concorrência entre rotinas que limpam tabelas compartilhadas. A suíte `connection.test.ts` não foi incluída porque contém contagens fixas de tabelas/índices vinculadas a outro snapshot de schema.

### Testes da aplicação

| Verificação | Resultado |
|---|---|
| Affiliate referral | 9 aprovados |
| Asaas webhook | 24 aprovados |
| Asaas outbox worker | 15 aprovados |
| Asaas outbox | 8 aprovados |
| Trial upgrade | 7 aprovados |
| Checkout HTTP | 22 aprovados |
| **Total** | **85 aprovados / 0 falhas** |
| `npx tsc --noEmit` | aprovado |
| `npm run build` | aprovado |
| `git diff --check` | aprovado |

O build exibiu mensagens `NEXT_PRERENDER_INTERRUPTED` durante a geração de páginas para rotas de API que leem `request.url`/`request.headers`; o Next.js classificou as rotas como dinâmicas e concluiu o build com sucesso.

## 4. Estado final observado

- Clone de teste: 24 tabelas públicas e 62 índices; `organizations.affiliate_code` e `agillex_checkout_intents.affiliate_code` presentes; `affiliate_payment_refs` presente.
- Banco original: permaneceu com 2 organizações e 2 usuários; a tabela `agillex_checkout_intents` continuou ausente. Nenhum dado original foi alterado.
- O clone temporário foi mantido para permitir inspeção/repetição; não é banco de produção.

## 5. Pendências para homologação completa

1. Reconciliar o estado real do banco `homologacao_db` com a documentação anterior e determinar por que as migrations/schema esperados não estão presentes.
2. Preparar uma base de homologação integral e reproduzível, incluindo as tabelas de hosting e demais dependências atuais, antes da suíte completa.
3. Executar o ciclo ponta a ponta em Asaas Sandbox: pagamento inicial, renovação, conversão de trial, upgrade, duplicidade e estorno.
4. Homologar o endpoint receptor PHP do AllLogic Partners e o HMAC compartilhado entre os ambientes.
5. Definir e validar regras financeiras ainda pendentes (estorno parcial, chargeback, saldo negativo e cancelamentos/alterações de plano).
6. Só depois planejar a implantação coordenada; não houve publicação nesta etapa.

---

## 6. Reconciliação completa do schema — atualização de 2026-12-17

Esta seção substitui qualquer conclusão anterior sobre a reconciliação do banco.

### 6.1 Causa da divergência histórica

O relatório `ETAPA-19-HOMOLOGACAO-MIGRATIONS-E-CREDENCIAIS.md` descrevia a validação das migrations em `BEGIN ... ROLLBACK`. Essa execução era apenas uma simulação e não persistia as estruturas. A inspeção confirmou que `homologacao_db` continua com 10 tabelas públicas e sem `agillex_checkout_intents`, `hosting_accounts` e demais tabelas criadas posteriormente. Portanto, não havia evidência de aplicação persistente das migrations no banco original.

### 6.2 Defeitos encontrados e corrigidos na migration RLS

A reprodução integral das 14 migrations encontrou dois defeitos em `20261212_rls_policies_public_tables.sql`:

1. A política genérica usava `organization_id` também na tabela `organizations`, que identifica o tenant pela própria coluna `id`.
2. `debt_payments` não possui `organization_id`; o isolamento precisa ser herdado por `debt_id` via `debt_records`.

Correções locais realizadas:
- `organizations`: a política usa `public.org_visible(id)`.
- `debt_payments`: política específica valida o `debt_id` contra `debt_records` e a organização visível.
- Demais tabelas com `organization_id`: mantida a política genérica.
- Nenhuma política foi aberta globalmente para contornar o erro.

### 6.3 Validação integral das migrations

- As 14 migrations foram executadas em sequência, dentro de uma única transação com `ROLLBACK`, no clone de diagnóstico. Após as correções, todas passaram.
- Em seguida, as 14 migrations foram aplicadas com `COMMIT` em um clone novo, `homologacao_db_alllogic_partners_reconciled`.
- O conjunto completo foi reaplicado uma segunda vez no mesmo clone; a reaplicação também passou, validando idempotência.
- Estado final do clone: 25 tabelas públicas, RLS habilitado nas 25, 21 políticas explícitas, duas organizações e dois usuários preservados.
- `affiliate_payment_refs` está com RLS habilitado e sem política de acesso direto, intencionalmente fail-closed; acesso deve ocorrer pelo backend privilegiado.
- O banco original permaneceu inalterado: 10 tabelas públicas, duas organizações, dois usuários, sem `agillex_checkout_intents`.

### 6.4 Suíte PostgreSQL completa

A primeira execução completa encontrou 4 falhas somente em `connection.test.ts`: o teste exigia nome literal `homologacao_db` e contagens estáticas de 23 tabelas/60 índices, incompatíveis com clones e com o schema atual. Os outros quatro arquivos já passaram.

Ajustes no harness:
- A proteção de conexão aceita apenas `homologacao_db` ou nomes derivados com prefixo `homologacao_db_`; outros bancos continuam bloqueados.
- `connection.test.ts` valida o prefixo do banco e a presença de tabelas/índices críticos, sem depender de contagens congeladas.

Execução final da suíte completa:

| Arquivo | Testes aprovados |
|---|---:|
| `connection.test.ts` | 4 |
| `asaas-outbox-integration.test.ts` | 7 |
| `multi-tenant.test.ts` | 4 |
| `checkout-integration.test.ts` | 4 |
| `auth-integration.test.ts` | 2 |
| **Total** | **21 / 21** |

### 6.5 Regressão final

- Testes de aplicação selecionados: **85 aprovados / 0 falhas**.
- Suíte PostgreSQL: **21 aprovados / 0 falhas**.
- `npx tsc --noEmit`: aprovado.
- `npm run build`: aprovado. O Next.js registrou avisos `NEXT_PRERENDER_INTERRUPTED` para rotas de API que leem `request.url`/`request.headers`, classificou-as como dinâmicas e concluiu o build com sucesso.
- `git diff --check`: aprovado.

### 6.6 Limite da conclusão

A reconciliação do schema foi concluída e reproduzida somente em clones descartáveis. O banco `homologacao_db` original não recebeu as migrations. A aplicação persistente das migrations no banco original continua sendo uma etapa operacional separada, que exige backup, janela e autorização explícita. Também não houve teste financeiro real ponta a ponta no Asaas Sandbox nem homologação do endpoint PHP/HMAC do AllLogic Partners.

## 7. Receptor PHP e preparação do worker — atualização de 2026-12-17

### 7.1 Receptor PHP em ambiente descartável

- A imagem local `php:8.4-cli` contém PDO SQLite e foi usada sem acesso a qualquer banco real.
- `affiliate-event.php`, `partners-common.php`, `affiliate.php` e `track.php`: lint PHP aprovado, sem erros de sintaxe.
- O smoke test `Site/scripts/partners-smoke-test.py` foi executado contra uma cópia temporária do endpoint PHP, com SQLite descartável e segredo HMAC aleatório efêmero.
- **17 verificações passaram**, incluindo cadastro pendente, bloqueio de login antes da aprovação, sessão/CSRF, tracking, assinatura HMAC válida, assinatura inválida, timestamp expirado, afiliado inexistente, idempotência de evento e pagamento, taxas por categoria, estorno integral e rejeição de estorno parcial.
- Container, cópia de código e banco SQLite temporário foram removidos ao final. Nenhum arquivo de dados do site institucional foi alterado.

### 7.2 Asaas Sandbox — credencial somente leitura

- `ASAAS_ENVIRONMENT=sandbox`.
- `ASAAS_API_KEY` autenticou com sucesso em `GET /v3/myAccount` no endpoint Sandbox (HTTP 200). Nenhum dado da conta foi exibido.
- `ASAAS_WEBHOOK_TOKEN` continua placeholder. Nenhum webhook real pode ser validado até que um token dedicado seja configurado no Hub e no painel Asaas Sandbox.
- Não foram criados clientes, cobranças, assinaturas, pagamentos ou webhooks externos nesta etapa.

### 7.3 Bloqueios de integração operacional

- `.env.homologacao` não contém `ALLLOGIC_PARTNERS_WEBHOOK_URL` nem `ALLLOGIC_PARTNERS_WEBHOOK_SECRET`.
- O segredo privado do cPanel (`partners-config.php`) não existe nesta estação; somente o template sem segredo foi encontrado.
- O `docker-compose.yml` de produção não repassava as duas variáveis de integração para o container `matriz-saas`. Foram adicionadas como referências de ambiente, sem valores ou segredos, e o teste de contrato do Compose foi ampliado.
- As variáveis não foram adicionadas ao `.env.homologacao` nem preenchidas com placeholders ativos, para evitar que um worker com eventos pendentes tente enviar eventos financeiros ao site institucional antes da configuração segura.
- O endpoint PHP foi testado localmente, mas ainda não foi testado no cPanel remoto. O smoke test foi explicitamente limitado a `localhost`.

### 7.4 Próximas dependências externas

1. Definir `ASAAS_WEBHOOK_TOKEN` forte e cadastrá-lo no webhook do Asaas Sandbox.
2. Definir o mesmo segredo HMAC independente nos dois lados: `ALLLOGIC_PARTNERS_WEBHOOK_SECRET` no Hub e `webhook_secret` no arquivo privado do cPanel.
3. Configurar `ALLLOGIC_PARTNERS_WEBHOOK_URL` no ambiente do Hub e repassar as variáveis ao container após janela de implantação.
4. Confirmar que o endpoint PHP e a configuração privada estão publicados no cPanel; depois executar teste HTTP autenticado no ambiente de homologação, sem reutilizar o endpoint de produção.
5. Somente após esses passos criar cobranças de teste e validar os eventos Asaas ponta a ponta.

**Nenhuma publicação foi realizada.** Não houve commit, push, deploy, alteração no cPanel, alteração no webhook Asaas ou criação de transações Sandbox.

### 7.5 Ressalva adicional identificada na validação do Compose

`docker compose config --quiet` concluiu, mas emitiu avisos de interpolação para um valor de variável de ambiente iniciado por `$` (formato de chave Asaas). O Compose está interpretando parte do valor como referência a outra variável. Antes de qualquer recriação do serviço, é necessário corrigir a forma de fornecer esse valor (por exemplo, arquivo env com quoting/escape apropriado ou injeção segura via ambiente), sem imprimir o segredo em logs. Nenhum container de aplicação foi recriado nesta etapa.

### 7.6 Correção da interpolação e checklist de credenciais — atualização de 2026-12-17

- A causa foi localizada no `.env` padrão: `ASAAS_API_KEY` continha `$` e estava sem quoting literal. O `.env.homologacao` já usava aspas simples.
- A linha de `ASAAS_API_KEY` no `.env` foi envolvida em aspas simples, sem alterar o valor. O arquivo continua ignorado pelo Git e com permissão `0600`.
- Validação posterior: `docker compose -f docker-compose.yml config --quiet` concluiu sem avisos; `docker compose --env-file .env.homologacao -f docker-compose.homologacao.yml config --quiet` também concluiu sem avisos.
- Nenhum container foi criado, reiniciado ou recriado. A validação foi somente de sintaxe/interpolação da configuração.
- Foi criado `docs/ALLLOGIC-PARTNERS-CREDENTIALS-CHECKLIST.md`, com separação dos três segredos (chave API Asaas, token do webhook Asaas e segredo HMAC Partners), destino do endpoint, configuração privada cPanel, sequência de ativação e critérios de bloqueio.
- A correção removeu os avisos de interpolação, mas não substitui a verificação operacional de que o processo/container recebe as variáveis esperadas. Essa confirmação permanece para a janela de implantação de homologação.

### 7.7 Isolamento do endpoint de homologação — atualização de 2026-12-17

A revisão do contrato de entrega encontrou uma incompatibilidade: o worker aceitava apenas `alllogiconline.com.br` e `www.alllogiconline.com.br`, enquanto a documentação orientava usar um host de homologação. Isso impedia um subdomínio dedicado e incentivava, por engano, o uso do endpoint de produção.

Correção local: o worker agora aceita HTTPS somente no domínio raiz `alllogiconline.com.br` ou em subdomínios cujo hostname termine exatamente em `.alllogiconline.com.br`. Um host enganoso como `alllogiconline.com.br.evil.example` continua rejeitado. A suíte do worker foi ampliada para cobrir os dois casos.

`partners-homologacao.alllogiconline.com.br` é apenas o hostname proposto nos documentos; a consulta DNS local de 17/12/2026 não retornou endereço. DNS, vhost, TLS, publicação do endpoint e banco isolado ainda precisam ser provisionados/confirmados no cPanel antes de usar essa URL. Nenhuma alteração externa foi realizada.

## 20/12/2026 — Hub local isolado disponibilizado

- Container agillex-hub-homologacao-local em execução, publicado somente em 127.0.0.1:3310.
- Banco usado: homologacao_db no container homologacao-postgres, com role dedicada partners_hub_app. Backup integral prévio: backups/pre-hub-isolated-start-20261220.sql (SHA-256 ed8921484b7f32c06029161450d4d60776a0ab447e533e6dbbb31dba3d86c041).
- A role e a URL de banco foram mantidas em .env.hub-local, modo 0600, fora do versionamento.
- Hub confirmou conexão com o PostgreSQL e carregou callback financeiro, lookup e conversão apontando para partners-homologacao. Callback respondeu HTTP 405 a GET, confirmando alcance e exigência do método POST.
- Rotas: /login 200; /api/auth/me 401 sem sessão; /api/webhooks/asaas 405 a GET.
- Testes unitários Partners: 27/27 PASS.
- Nenhuma cobrança, checkout ou chamada de evento financeiro POST foi criada nesta preparação.
- Build de imagem padrão ainda apresenta conflito npm ci (Vitest 5.1.0 x @types/node 20). Container atual usa artefato standalone pré-gerado em 17/12. Resolver build limpo e rodar teste integrado financeiro em banco descartável são próximos critérios de aceite.

## 20/12/2026 — Correção de compatibilidade do build Node/Vitest

- Causa confirmada: Vitest 5.1.0 declara peer de `@types/node` `^22.0.0 || >=24.0.0`; o projeto mantinha `@types/node ^20`. Além disso, Vitest 5.1.0 exige Node `^22.12.0 || ^24.0.0 || >=26.0.0`; a imagem Docker usava Node 20.
- Corrigido `@types/node` para `^22.20.8` e atualizado o lockfile. `npm ci` limpo concluiu sem conflito ERESOLVE.
- Dockerfile atualizado de `node:20-alpine` para `node:22-alpine`, compatível com o engine declarado pelo Vitest.
- Build Next.js 16.4.6 no host: PASS (compilação, TypeScript e geração de 39 rotas). Avisos de prerender interrompido em rotas API dinâmicas foram tratados pelo Next e não impediram o build.
- Suíte Vitest completa: 37 arquivos passaram, 3 ignorados; 334 testes passaram, 9 ignorados. O comando terminou com exit code 0. Logs contêm erros esperados em cenários de falha simulada; há pelo menos um teste que registra falha de mock de scheduler, embora a suíte esteja verde.
- O teste de imagem Docker Node 22 foi iniciado; `npm ci` dentro da imagem concluiu sem aviso EBADENGINE, mas a cópia de node_modules no builder legado do Docker ficou excessivamente lenta. O processo de build foi interrompido sem afetar containers em execução. Portanto, a imagem completa ainda precisa de validação com BuildKit/buildx.
- `npm ci` reportou 9 vulnerabilidades transitivas (8 moderadas, 1 crítica). Não foi executado `npm audit fix`, para evitar atualizações amplas e não revisadas; a triagem dessas vulnerabilidades é pendência separada.
- Não houve recriação/reinício do container do Hub, deploy, alteração de banco, chamada Asaas, commit ou push. A instância local continua usando a imagem/artefato anterior.

## 20/12/2026 — Build reproduzível do Agillex Hub (Node 22 / BuildKit)

- Dependências alinhadas: `@types/node ^22.20.8`; override npm restrito `cross-spawn 7.1.1` para corrigir advisories críticos herdados pelo ESLint 9.39.5.
- Dockerfile usa `node:22-alpine`; Buildx 0.39.1 foi instalado somente no diretório de plugins do usuário (sem alteração global/containers).
- Três testes tinham imports absolutos vinculados ao caminho `/home/dresler/...`; foram convertidos para alias `@/` portável. `npx tsc --noEmit`: PASS.
- Instalação limpa local e no estágio Docker: PASS.
- Vitest após correção dos imports: 37 arquivos PASS, 3 skipped; 334 testes PASS, 9 skipped.
- BuildKit completo: `DOCKER_BUILDKIT=1 docker build -t agillex-hub-build-check:local .`: PASS. Next.js 16.4.6 compilou, TypeScript passou, 39 páginas/rotas geradas e imagem final exportada.
- Smoke check da imagem: Node v22.23.3, usuário não-root `nextjs`, comando `node server.js`; imagem local com aproximadamente 78,6 MB.
- npm audit: vulnerabilidades críticas zeradas; restam 8 moderadas no total. A auditoria de produção identifica uma moderada em `semver` transitivo de `sharp`; as demais são de dependências de desenvolvimento. Nenhuma correção automática em lote foi aplicada.
- Não foram iniciados/recriados containers de aplicação, nem alterados banco, dados de teste ou produção. Imagem criada apenas localmente, tag `agillex-hub-build-check:local`; sem publicação, commit ou push.

## 20/12/2026 — Validação integrada da imagem Docker isolada

- Imagem recém-construída executada em container paralelo `agillex-hub-image-integration-test`, porta local `127.0.0.1:3311`, sem reiniciar nem substituir o container de homologação anterior.
- Container ligado somente à rede Docker `agillex-hub_homologacao-network`; PostgreSQL e Redis de homologação dedicados.
- Criado clone descartável `homologacao_db_hub_image_test_20261220` a partir do banco de homologação, com 26 tabelas públicas e 290 colunas. A aplicação nova usa exclusivamente esse clone.
- Configuração de ambiente veio de `.env.homologacao`; aspas literais de variáveis que continham segredos foram removidas no arquivo temporário de execução, pois Docker `--env-file` não interpreta aspas como shell. Nenhum segredo foi impresso ou adicionado ao repositório.
- HTTP da aplicação: `/login` 200; `/checkout?ref=...` 200; raiz redireciona para login (307); endpoints protegidos sem sessão retornam 401/400 conforme esperado.
- Suíte unitária/regressão: 37 arquivos aprovados, 3 ignorados; 334 testes aprovados, 9 ignorados.
- Suíte PostgreSQL real executada no clone isolado: 5 arquivos aprovados, 21 testes aprovados, sem falhas.
- Conectividade real dentro do container: PostgreSQL CONNECTED; Redis CONNECTED; Evolution API de homologação GET 200; Asaas Sandbox GET /myAccount 200; Partners homologação recebeu POST assinado válido estruturalmente e respondeu 400 Payload inválido (não 401 de assinatura), confirmando validação HMAC e alcançabilidade do endpoint.
- Um primeiro probe Asaas retornou 401 porque o formato literal de aspas do env-file foi interpretado como parte da chave; o arquivo temporário foi normalizado e o container paralelo recriado. A consulta read-only seguinte retornou 200.
- Nenhum pagamento/cobrança foi criado, nenhuma mensagem WhatsApp foi enviada e nenhum evento financeiro foi enviado ao ledger. Não foi executado fluxo de webhook de pagamento real. O token de webhook Asaas no arquivo de homologação aparenta ser placeholder; confirmar/substituir por token exclusivo de sandbox antes do teste autenticado de webhook.
- O container paralelo permanece em execução para continuidade dos testes. O container de homologação anterior permaneceu intacto. Não houve alteração em produção, commit, push ou publicação externa.
- Higienização pós-teste: removidos do clone exclusivamente os dois registros sintéticos residuais identificados (`evt-falha` / `key:falha`), sem tocar no banco de origem. A configuração de `ASAAS_WEBHOOK_TOKEN` está marcada como placeholder, portanto o teste de autenticação do webhook permanece bloqueado até disponibilização de token exclusivo de sandbox.
