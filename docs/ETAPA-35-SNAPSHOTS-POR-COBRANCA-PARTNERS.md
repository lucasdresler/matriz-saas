# Etapa 35 — Modelo conservador de snapshots por cobrança

**Data:** 17/12/2026  
**Estado:** regra pura e migration aditiva criadas localmente; integração no webhook/outbox ainda não conectada; v2 permanece desativada.

## Objetivo
Derivar um registro econômico imutável para cada pagamento/parcela, preservando a atribuição e as condições da contratação sem confiar no valor isolado recebido no webhook.

## Implementação local
- src/lib/affiliate-installment-snapshot.ts: construtor puro de snapshot por cobrança.
- src/lib/__tests__/affiliate-installment-snapshot.test.ts: nove cenários de validação.
- supabase/migrations/20261217_alllogic_partners_installment_snapshots.sql: tabela affiliate_payment_installment_snapshots, unicidade por asaas_payment_id, vínculo lógico à assinatura/evento, cópia da atribuição e dos valores contratuais, hashes de origem e do snapshot, índices e trigger de imutabilidade.
- O registro por cobrança é separado de affiliate_payment_refs (snapshot da referência/contratação) e do ledger de comissões.
- A chave idempotente natural do snapshot é o asaas_payment_id; correções futuras devem ser lançadas como ajustes financeiros, não UPDATE/DELETE.

## Regra fail-closed
A versão inicial só considera elegível uma cobrança cujo valor em centavos seja exatamente igual ao valor original do snapshot contratual, em BRL, com assinatura e hash de origem válidos.
- Mensalidade recorrente com valor inalterado pode passar pela regra.
- Plano anual parcelado, desconto, reajuste, cobrança parcial, pacote misto ou qualquer divergência de valor não é rateado por aproximação: fica inelegível para comissão automática até existir composição econômica explícita e versionada.
- Isso é deliberadamente conservador. Não significa que o pagamento do cliente seja inválido; significa apenas que a base da comissão não pode ser inferida com segurança.

## Validação
- 5 arquivos focados: 69/69 testes aprovados.
- npx tsc --noEmit: exit 0.
- git diff --check: exit 0.
- A suíte de webhook exibiu logs esperados de cenários negativos (token ausente/inválido, falha de persistência e JSON inválido); os testes passaram.

## Limites e próximos passos
- O helper ainda não é chamado pelo webhook.
- A migration ainda não foi aplicada em banco local, homologação ou produção.
- O webhook ainda não persiste snapshots por pagamento nem inclui a composição econômica completa no payload de outbox.
- Próxima integração deverá, dentro da transação do webhook, localizar a referência imutável, validar o pagamento, inserir snapshot por payment ID e só então enfileirar efeito financeiro com a mesma identidade idempotente.
- Deve ser resolvida explicitamente a relação entre eventos de pagamento e assinatura para cobranças recorrentes; não usar fallback textual de externalReference como fonte suficiente de base econômica.
- O contrato do receptor PHP e o ledger continuam sem alterações nesta etapa.

Nenhuma alteração remota, migration aplicada, webhook real, produção, restart, commit, push ou deploy foi executado.
