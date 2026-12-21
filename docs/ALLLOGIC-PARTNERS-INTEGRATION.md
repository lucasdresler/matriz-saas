# Integração AllLogic Partners — Agillex Hub

## Objetivo

Propagar a referência de afiliado capturada no site institucional até o checkout/Asaas e transmitir pagamentos confirmados ou estornados ao ledger do AllLogic Partners, sem duplicar a fonte de verdade financeira do Agillex Hub.

## Fluxo

1. O site institucional captura `?ref=AL-...`, registra o clique e mantém a referência por 60 dias.
2. O script do site acrescenta `ref` aos links para `hub.agillex.com.br` e `hub.alllogiconline.com.br`.
3. A página de checkout persiste a referência em cookie de domínio apropriado.
4. O endpoint de checkout lê o cookie:
   - trial: grava `organizations.affiliate_code`;
   - checkout direto: grava `affiliate_payment_refs` por payment ID ou subscription ID e, para SaaS, inclui referência compacta em `externalReference`;
   - upgrade de trial: copia a referência do workspace para `agillex_checkout_intents.affiliate_code`.
5. O webhook Asaas resolve a referência e cria efeito `affiliate_commission` na Transactional Outbox.
6. O worker assina o payload com HMAC-SHA256 e envia ao endpoint PHP institucional.
7. O receptor valida assinatura, timestamp, afiliado, categoria e valor; grava comissão idempotentemente ou reverte em caso de estorno.

## Migration

Aplicar `supabase/migrations/20261216_alllogic_partners_attribution.sql` no PostgreSQL do Hub antes de ativar a versão nova de checkout/webhook.

A migration adiciona:
- `organizations.affiliate_code`
- `agillex_checkout_intents.affiliate_code`
- `affiliate_payment_refs`, com RLS habilitado e sem política para acesso direto de usuários.

## Variáveis de ambiente

Definir no ambiente do Hub:

```env
ALLLOGIC_PARTNERS_WEBHOOK_URL=https://partners-homologacao.alllogiconline.com.br/api/affiliate-event.php
ALLLOGIC_PARTNERS_WEBHOOK_SECRET=<mesmo segredo privado do cPanel>
```

O segredo deve ser aleatório, forte e idêntico nos dois sistemas. Não colocar valor real no `.env.example`, Git ou logs. O worker aceita HTTPS no domínio raiz `alllogiconline.com.br` ou em subdomínios sob esse domínio; para homologação, usar um subdomínio dedicado e isolado, nunca o endpoint de produção.

No cPanel, colocar o segredo em `/home2/alllogiconline/partners-config.php`, fora de `public_html`, seguindo `Site/scripts/partners-config.example.php`.

## Eventos

- `PAYMENT_CONFIRMED`: cria comissão pendente.
- `PAYMENT_RECEIVED`: cria comissão pendente, sem duplicar o mesmo pagamento.
- `PAYMENT_REFUNDED`: reverte a comissão integral do pagamento. Estornos parciais ainda não são rateados proporcionalmente e exigem validação específica antes de serem habilitados.

O receptor PHP exige:
- timestamp com tolerância de 5 minutos;
- HMAC-SHA256 sobre `timestamp + "." + rawBody`;
- `eventId` e `paymentId` para idempotência;
- moeda BRL e valor positivo;
- código de afiliado existente e não suspenso.

## Categorias

O Hub envia somente categorias homologadas:
- `saas`: 20% para os seis produtos da Família Agillex: Agenda, Atende, Hub/Combo, Cobrança, Reputação e GED;
- `hosting`: 20% recorrente para hospedagem gerenciada cPanel e VPS/Nuvem Dedicada gerenciada.

Os seis produtos da Família Agillex são elegíveis a 20%; VPS/Nuvem Dedicada gerenciada também recebe 20% recorrente mensal na categoria `hosting`. Registro e renovação de domínios permanecem sem comissão padrão até regra específica homologada. Para hospedagem, o código também é transportado no sufixo da `externalReference` como fallback, preservando o prefixo `hosting:plano:domínio` usado pela validação de provisionamento.

Sites (20% pontual) e sistemas sob medida (15% pontual) dependem de eventos de cobrança fora do checkout SaaS do Hub. VPS/Nuvem Dedicada é classificada como `hosting` e comissionada a 20% por mensalidade elegível liquidada.

## Condições de implantação

- Não aplicar migration automaticamente durante build/deploy.
- Fazer backup do PostgreSQL antes da migration.
- Configurar ambos os segredos antes de habilitar o webhook.
- Executar testes em Asaas Sandbox.
- Validar pagamento inicial, renovação, trial convertido, duplicidade e estorno.
- Não alterar, recriar ou substituir dados financeiros existentes.
- Não executar commit, push ou deploy nesta etapa.

## Leads manuais — ponte de atribuição (Etapa 43)

O Partners expõe POST /api/affiliate-lead-attribution.php, protegido por HMAC-SHA256:
- X-AllLogic-Timestamp: Unix epoch em segundos, tolerância de 5 minutos;
- X-AllLogic-Signature: HMAC-SHA256 de timestamp + ponto + rawBody, com o mesmo ALLLOGIC_PARTNERS_WEBHOOK_SECRET;
- payload: schemaVersion, e-mail, telefone, CNPJ (quando disponível), código de afiliado atual, timestamp assinado do clique e prova HMAC do clique.

O endpoint consulta somente leads aceitos e ainda protegidos. O Hub chama a ponte no checkout direto e no upgrade antes de definir o código comissionável. Um clique assinado dentro da janela de 60 dias e anterior ao protocolo preserva o Last-Click. Clique posterior ao protocolo não substitui o lead manual aceito. Se a prova do clique não puder ser validada, o código atual é preservado de forma conservadora. Sem URL de lookup configurada, o Hub mantém o comportamento anterior.

O site gera a prova de clique em track.php, vinculando código e timestamp com HMAC. O script encaminha ref, ref_at e ref_proof; a página de checkout grava os dados em cookies no domínio do Hub. O endpoint não retorna dados pessoais do prospect.

Adicionar ao ambiente do Hub, somente após publicar o endpoint e homologar:
ALLLOGIC_PARTNERS_LEAD_LOOKUP_URL=https://alllogiconline.com.br/api/affiliate-lead-attribution.php

A variável é opcional até homologação. O segredo é o mesmo já usado no webhook financeiro e nunca deve aparecer no .env.example, Git ou logs.

Estado local: código e testes implementados nos dois projetos; variável de lookup não está configurada no .env local. Não houve chamada ao endpoint remoto. O Hub falha a resolução se a ponte estiver configurada mas indisponível, para não concluir checkout com atribuição silenciosamente não validada; portanto, configurar apenas depois de homologação.

Estado atualizado após as Etapas 44–50: CRM continua com verificação administrativa manual; conversão automática por PAYMENT_RECEIVED e Transactional Outbox está implementada localmente, mas depende de configuração HMAC e homologação em bancos isolados. A fila de notificações transacionais e o worker CLI também estão implementados localmente; cron cPanel e entrega real de e-mail permanecem pendentes. A recuperação de claims respeita max_attempts mesmo após interrupção. Teste E2E entre bancos permanece pendente.


## Conversão automática de leads manuais — implementação local

O resolver HMAC retorna o protocolo ALP apenas quando a fonte é manual_lead (lead aceito e protegido). O checkout persiste esse protocolo em affiliate_payment_refs.manual_lead_protocol. Em PAYMENT_RECEIVED, o webhook agenda affiliate_lead_conversion no Transactional Outbox; o worker envia HMAC para POST /api/affiliate-lead-conversion.php. O callback verifica protocolo, código do afiliado e referência Asaas, e muda accepted para converted.

- Não converte em PAYMENT_CREATED ou PAYMENT_CONFIRMED.
- O efeito é idempotente por protocolo no outbox e por referência de pagamento no endpoint.
- O callback não cria comissão nem altera o ledger financeiro.
- Configurar no Hub: ALLLOGIC_PARTNERS_LEAD_CONVERSION_URL=https://alllogiconline.com.br/api/affiliate-lead-conversion.php; usa o mesmo segredo HMAC.
- Aplicar migration 20261217_alllogic_partners_manual_lead_conversion.sql antes de publicar.
- Permanece inativo até homologação em cópias isoladas dos bancos.

### Atualização de idempotência do callback de leads — Etapa 52

O callback PHP também persiste o eventId Asaas em recibos append-only na mesma transação da conversão. O mesmo eventId reentregue retorna duplicado; outro eventId do mesmo pagamento gera recibo adicional sem reconverter; reutilização de um eventId para outro lead/referência resulta em HTTP 409. A idempotência por referência de pagamento continua ativa. Alteração local ainda não publicada nem homologada entre os bancos.

### Proteção de entrada HTTP — Etapa 53

Os endpoints HMAC do Partners exigem Content-Type application/json (parâmetros charset permitidos). Limites de corpo: 16 KiB para lookup e conversão de leads; 64 KiB para eventos financeiros. Respostas de bloqueio: HTTP 415 para mídia incompatível e HTTP 413 para excesso. O Hub já envia application/json; não alterar o cabeçalho nem exceder os limites no contrato de payload.
