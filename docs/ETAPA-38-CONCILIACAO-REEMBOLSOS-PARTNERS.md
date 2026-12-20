# Etapa 38 — conciliação cumulativa de reembolsos Partners

**Data:** 17/12/2026  
**Estado:** implementação local parcial; não integrada ao outbox nem habilitada.

## Implementado no receptor PHP

- O ramo financeiro v2 reconhece PAYMENT_PARTIALLY_REFUNDED e PAYMENT_REFUNDED como eventos de reembolso, mantendo chargebacks fora desse fluxo.
- Exige schemaVersion=2, refundEvidence=present, moeda BRL, paymentId, eventId e total cumulativo positivo de reembolsos efetivamente concluídos (DONE).
- Busca a comissão e o snapshot imutável pelo paymentId; não cria comissão a partir de evento de reembolso.
- Compara o total cumulativo atual com affiliate_commissions.cumulative_refunded_amount; regressão ou divergência de snapshot interrompe a transação.
- Calcula somente a reversão incremental e registra lançamento negativo refund_reversal no ledger append-only.
- Chave de idempotência do efeito: paymentId + total cumulativo conciliado. Reentregas com mesmo acumulado são no-op.
- Reembolso integral reverte o saldo de comissão restante e marca a comissão como reversed.
- refundEvidence=missing é rejeitado. O Hub normalizador soma apenas refunds DONE; PENDING e CANCELLED não entram no total.
- Sem discriminação monetária por item, reembolso parcial de snapshot misto (eligibleAmount != originalAmount) falha fechado e exige conciliação manual.

## Contrato esperado pelo receptor

```json
{
  "schemaVersion": 2,
  "eventId": "asaas-event-id",
  "eventType": "PAYMENT_PARTIALLY_REFUNDED",
  "paymentId": "asaas-payment-id",
  "currency": "BRL",
  "refundEvidence": "present",
  "cumulativeRefundedAmount": 20.00
}
```

O campo cumulativeRefundedAmount deve ser a soma de todos os refunds[].value com status=DONE, nunca o valor do evento isolado nem o valor total da cobrança. A assinatura HMAC continua sendo aplicada pelo endpoint de entrada.

## Testes executados

- Reembolso parcial incremental.
- Segundo evento com novo acumulado calcula somente o delta.
- Reentrega do mesmo acumulado não duplica lançamento.
- Ausência de evidência falha fechado.
- Regressão do acumulado falha fechado.
- Reembolso integral reverte somente o saldo ainda não revertido.
- Testes financeiros legados de cálculo, ledger e chargeback continuam aprovados.

Runtime PHP 7.4.33 + SQLite em memória: 11 cenários do receptor v2 aprovados; 11 testes financeiros legados aprovados. Hub normalizador: 12/12 testes aprovados.

## Limites e pendências

1. O Hub ainda não normaliza e enfileira os eventos de reembolso no outbox.
2. O contrato v2 de reembolso ainda não foi enviado pelo Hub nem exercitado ponta a ponta.
3. O fluxo de chargeback/reserva/liberação continua pendente.
4. Reembolso parcial de pacote misto exige rateio por item e permanece bloqueado.
5. Nenhuma migration remota foi aplicada; nenhum webhook real, produção, deploy, commit ou push foi executado.
6. PARTNERS_FINANCIAL_V2_ENABLED continua false.

## Integração Hub / Outbox — implementação local adicional

- O webhook agora reconhece `PAYMENT_PARTIALLY_REFUNDED` e `PAYMENT_REFUNDED` pelo normalizador financeiro, soma somente `DONE` e valida o snapshot imutável da cobrança antes de criar o efeito.
- O efeito é gravado como `affiliate_commission` no Transactional Outbox, com chave idempotente por `paymentId` e total cumulativo em centavos. O worker existente envia o JSON v2 com HMAC ao endpoint institucional; não há chamada externa dentro da transação do webhook.
- O contrato do worker foi testado com evento de reembolso, assinatura HMAC e preservação do corpo JSON.
- A flag é controlada por `PARTNERS_FINANCIAL_V2_ENABLED=true`; permanece desligada por padrão e não foi definida em `.env`.
- Criado `src/lib/asaas-partners-refund-recovery.ts` e `scripts/reconcile-partners-refunds.ts`. A rotina percorre eventos persistidos em páginas, agrupa por cobrança e enfileira somente o maior acumulado DONE observado por paymentId, evitando enviar uma sequência fora de ordem. Usa a mesma chave idempotente do webhook.
- A rotina de recuperação é explícita e não é executada pelo webhook/worker automaticamente. Ela deve ser usada em janela controlada de homologação após validação do snapshot e antes de qualquer ativação financeira.
- Não há teste real de PostgreSQL nem execução da rotina de recuperação contra banco; ela foi validada por TypeScript/build, não por conexão remota.

## Trava de segurança da flag

- O webhook só cria efeitos de comissão/reembolso quando PARTNERS_FINANCIAL_V2_ENABLED=true.
- O worker também verifica a mesma flag antes de qualquer POST para o receptor. Se estiver desligada, mantém a linha pendente, devolve a tentativa e não consome o limite de retentativas.
- A rotina de recuperação exige a flag explicitamente ligada; sem isso aborta antes de consultar/enfileirar dados.
- Portanto, ligar apenas o webhook ou executar acidentalmente a rotina de recuperação não basta para enviar eventos enquanto o worker permanecer desabilitado.

## Continuidade — Etapa 39
O fluxo de chargebacks foi implementado em etapa separada, sem misturar estados de disputa com refunds. Ver ETAPA-39-CHARGEBACKS-PARTNERS.md.
