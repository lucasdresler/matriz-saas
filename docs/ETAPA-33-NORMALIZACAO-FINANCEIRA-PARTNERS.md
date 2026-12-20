# Etapa 33 — Normalização financeira Asaas para AllLogic Partners

**Data:** 17/12/2026  
**Estado:** camada pura implementada e testada; integração financeira v2 ainda desativada.  
**Escopo:** Hub local. Nenhuma migration foi aplicada em banco remoto, nenhum webhook real foi enviado e nenhuma credencial foi alterada.

## 1. Evidência oficial incorporada

A documentação oficial do Asaas estabelece:

- `PAYMENT_CONFIRMED`: pagamento efetuado, mas o saldo ainda não está disponível.
- `PAYMENT_RECEIVED`: cobrança recebida, com valor disponível na conta.
- Reembolso: somente itens de `payment.refunds[]` com status `DONE` entram no total devolvido; `PENDING` e `CANCELLED` não entram.
- Pode haver vários reembolsos por cobrança; todos os itens devem ser somados.
- Chargeback: `payment.chargeback.id` identifica a disputa; estados `REQUESTED`, `IN_DISPUTE`, `DISPUTE_LOST`, `REVERSED` e `DONE` têm significados distintos.
- Em cobrança parcelada, um único chargeback pode gerar eventos para várias parcelas afetadas; o mesmo ID de chargeback pode aparecer em múltiplos eventos.
- Após disputa vencida, o evento `PAYMENT_AWAITING_CHARGEBACK_REVERSAL` antecede a recuperação financeira, que pode ser confirmada posteriormente por `PAYMENT_RECEIVED`.

Fontes:
- https://docs.asaas.com/docs/payment-events
- https://docs.asaas.com/docs/refunds
- https://docs.asaas.com/docs/contestando-um-chargeback
- https://docs.asaas.com/docs/faq-chargeback
- https://docs.asaas.com/reference/retrieve-refunds-of-a-single-payment

## 2. Implementação local

Criados:

- `src/lib/asaas-financial-normalizer.ts`: normalizador puro, sem acesso a banco, rede, outbox ou Partners.
- `src/lib/__tests__/asaas-financial-normalizer.test.ts`: fixtures e testes de valores, refunds e estados de chargeback.

O normalizador:
- converte valores decimais em centavos;
- soma todos os refunds `DONE`;
- ignora `PENDING` e `CANCELLED`;
- diferencia array `refunds[]` ausente de array presente vazio;
- rejeita estados/valores desconhecidos, total reembolsado acima do original e identidade incompleta;
- diferencia abertura, perda pendente, vitória aguardando reversão, liberação e débito definitivo do chargeback;
- não presume que `PAYMENT_REFUNDED` seja chargeback sem evidência em `payment.chargeback`.

A normalização ainda não cria snapshot financeiro nem transmite evento. Isso é intencional: a atribuição atual em `affiliate_payment_refs` contém código, plano, categoria, ciclo e IDs Asaas, mas não contém valor elegível imutável, taxa efetiva, itens de preço ou referência de versão do cálculo. Sem esse snapshot, pacotes mistos e itens não comissionáveis não podem ser calculados com segurança.

## 3. Correção da aquisição da comissão

O webhook local foi ajustado para que o efeito `affiliate_commission` seja criado somente em `PAYMENT_RECEIVED`, não em `PAYMENT_CONFIRMED`. Isso alinha a aquisição da comissão à regra aprovada: valor elegível efetivamente recebido e liquidado.

A ativação de trial e notificações existentes continuam no fluxo legado. O evento `PAYMENT_CONFIRMED` não gera crédito de comissão.

O tratamento legado de `PAYMENT_REFUNDED` ainda não foi substituído pelo normalizador; portanto, a integração de estornos permanece bloqueada até o receptor v2 e a conciliação cumulativa estarem implementados.

## 4. Testes executados

Comando:
`npx vitest run src/lib/__tests__/asaas-financial-normalizer.test.ts src/lib/__tests__/asaas-webhook.test.ts src/lib/__tests__/asaas-outbox.test.ts src/lib/__tests__/asaas-outbox-worker.test.ts src/lib/__tests__/affiliate-referral.test.ts`

Resultado: **70/70 testes aprovados** em 5 arquivos.

Também executados:
- `npx tsc --noEmit`: aprovado.
- `git diff --check`: aprovado.

Os testes de webhook emitem logs esperados de cenários de token inválido, persistência falha e payload inválido; os testes passaram. Um cenário de mock da comparação de token retorna erro interno esperado pelo próprio mock, sem falha da suíte.

## 5. Pendências antes da integração v2

1. Criar migration versionada para snapshot imutável por cobrança/parcela: atribuição, plano, categoria, ciclo, valor original, valor elegível, taxa em basis points, moeda e versão do cálculo.
2. Definir e validar rateio de pacotes mistos e exclusão de itens/repasse de terceiros.
3. Resolver atribuição por cobrança/parcela com prioridade ao snapshot, sem fallback mutável para o estado atual do cookie.
4. Persistir eventos financeiros normalizados no outbox com chave de idempotência por efeito financeiro, não apenas por evento.
5. Implementar conciliação cumulativa de refunds `DONE` e delta idempotente no receptor PHP.
6. Implementar chargeback por `chargebackId` e parcela: reserva na abertura, nenhuma perda em `DISPUTE_LOST` isolado, débito definitivo em `DONE`, liberação somente após confirmação de recuperação.
7. Tratar eventos fora de ordem e reentregas sem duplicar reserva, reversão ou liberação.
8. Integrar ledger e payout no receptor PHP; validar saldo, compensações e liquidação residual.
9. Executar testes integrados em ambiente descartável e homologação isolada antes de qualquer ativação.

## 6. Segurança operacional

- Integração v2 não conectada ao webhook nem ao worker.
- Nenhum webhook Asaas real criado, alterado ou disparado.
- Nenhuma migration aplicada no PostgreSQL remoto.
- Nenhuma configuração de produção alterada.
- Nenhum container reiniciado.
- Nenhum commit, push ou deploy realizado.
