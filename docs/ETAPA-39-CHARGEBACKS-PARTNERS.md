# Etapa 39 — Chargebacks no AllLogic Partners v2

Data: 17/12/2026  
Status: implementação local + testes isolados; integração remota não ativada.

## Máquina de estados

- REQUESTED / IN_DISPUTE: abre ou atualiza a disputa e reserva a parcela correspondente da comissão. Não gera reversão definitiva.
- DISPUTE_LOST: estado de débito pendente; não reverte a comissão por si só.
- DONE: confirma o débito efetivo. O ledger baixa contabilmente a reserva e registra a reversão negativa, sem duplicar o efeito econômico.
- REVERSED em PAYMENT_AWAITING_CHARGEBACK_REVERSAL: vitória ainda aguardando confirmação; mantém a reserva.
- REVERSED em evento PAYMENT_RECEIVED com objeto chargeback: confirmação de recuperação; libera a reserva.
- Estado, valor, moeda, paymentId e chargebackId são validados. Ausência de snapshot ou valor não comprovado falha fechado.

## Implementação

- Hub: asaas-partners-chargebacks.ts normaliza evento e gera payload v2.
- Webhook: reconhece eventos de chargeback e os grava no Transactional Outbox na mesma transação do evento Asaas.
- Worker: usa o canal já existente, HMAC e a mesma feature flag financeira.
- Site: partners-event-v2.php despacha chargeback separadamente dos refunds.
- affiliate_disputes mantém reserved_amount individual por disputa; affiliate_commissions.reserved_amount mantém o agregado da comissão.
- Ledger é append-only e cada movimento usa source_reference único por chargeback/transição.

## Salvaguardas

- Chargeback não é tratado como refund.
- Abertura não reduz definitivamente a comissão; apenas reserva.
- DISPUTE_LOST não é prova de débito efetivo.
- DONE converte a reserva em débito líquido uma única vez.
- Recuperação só libera após confirmação inequívoca; estado intermediário não libera.
- Disputas múltiplas da mesma cobrança mantêm reservas individualizadas.
- Eventos sem chargebackId, valor ou snapshot correspondente são recusados.

## Testes

- Hub: testes do normalizador, builder e transporte HMAC.
- PHP: abertura, reserva proporcional, DISPUTE_LOST sem reversão, DONE com conversão da reserva e liberação após recuperação confirmada.
- Nenhuma migration foi aplicada em homologação; a coluna reserved_amount é adicionada pela inicialização local idempotente do schema SQLite.
- Nenhuma chamada ao Asaas, ao receptor remoto ou ao banco remoto foi executada.
- PARTNERS_FINANCIAL_V2_ENABLED continua desligada. Sem deploy, commit ou push.

## Revisão complementar — correções de integridade (Etapa 40, 17/12/2026)

A auditoria da liquidação identificou e corrigiu três riscos no receptor:
- O Asaas pode reutilizar chargeback.id em parcelas diferentes; a referência de disputa agora é composta por paymentId + chargebackId.
- Reservas simultâneas são limitadas ao saldo ainda disponível da comissão, sem exceder o crédito.
- Reembolsos já conciliados reduzem o saldo disponível para reserva/débito de chargeback; a conversão de reserva em débito só reverte o saldo remanescente.

Testes adicionais cobrem colisão entre parcelas, teto agregado de reserva e refund seguido de chargeback sem dupla reversão. Ver Site/docs/ETAPA-40-PROTECAO-PAYOUT-LEDGER-PARTNERS.md.

## Continuidade financeira — compensação pós-payout (Etapa 41, 17/12/2026)

Quando refund ou chargeback definitivo ocorre depois do payout, o ajuste agora é registrado como saldo de compensação sem juros e sem expiração. Créditos futuros amortizam a dívida em FIFO, respeitando reservas ativas. Ver Site/docs/ETAPA-41-COMPENSACAO-COMISSOES-PAGAS.md.

## Atualização — reserva parcial e payout fracionado (Etapa 42, 17/12/2026)

O payout agora libera a parcela incontroversa da comissão mesmo quando existe reserva de chargeback. Se a disputa for perdida após payout parcial, o débito consome primeiro o saldo ainda não pago; somente o excedente já transferido vira compensação futura. Refund após payout parcial segue a mesma separação.
