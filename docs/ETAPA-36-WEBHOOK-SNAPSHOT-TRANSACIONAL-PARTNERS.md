# Etapa 36 — persistência transacional do snapshot no webhook Asaas

**Estado:** implementação local; emissão de comissão v2 deliberadamente bloqueada até compatibilidade do receptor PHP.

### Implementado
- O resolver do Hub agora aceita atribuição financeira somente quando encontra uma referência em affiliate_payment_refs com snapshot v1, hash e versão válidos. Referências textuais/legadas sem snapshot não geram atribuição financeira.
- Em PAYMENT_RECEIVED, o webhook deriva o snapshot individual por paymentId com a regra fail-closed da etapa 35.
- A inserção do snapshot em affiliate_payment_installment_snapshots ocorre dentro da mesma transação PostgreSQL que persiste o evento Asaas e seus efeitos de outbox.
- Unicidade por paymentId; reentrega com mesmo hash reutiliza o snapshot existente; divergência de hash para o mesmo pagamento interrompe a transação em vez de sobrescrever histórico.
- O payload preparado para comissão utiliza eligibleAmount e taxa do snapshot, não o payment.value como base de comissão.
- Estorno integral não é mais convertido em comissão negativa simplista nesse caminho; o tratamento permanece reservado ao fluxo cumulativo de refunds DONE e ledger.

### Bloqueio deliberado
O receptor PHP atual ainda não valida schemaVersion 2 nem grava o ledger financeiro transacional. Por isso, PARTNERS_FINANCIAL_V2_ENABLED permanece false: o Hub persiste snapshots, mas não enfileira comissão financeira v2. Isso impede que o worker envie um contrato novo a um receptor legado e registre incorretamente um efeito como concluído.

### Validação
- Suíte focada: 69/69 testes em 5 arquivos.
- TypeScript npx tsc --noEmit: aprovado.
- git diff --check: aprovado.
- Logs de token ausente/inválido e falhas simuladas são cenários negativos esperados; não indicam falha dos testes.

### Não executado
- Migration não aplicada em banco local, homologação ou produção.
- Nenhum webhook real, chamada ao receptor, cobrança, restart, deploy, commit ou push.

### Próxima etapa
Implementar no receptor PHP a validação do contrato v2 e a escrita atômica no ledger SQLite, com idempotência por efeito financeiro. Só depois integrar o worker e habilitar o envio em homologação isolada.


### Atualização após Etapa 37 — receptor PHP v2 implementado localmente
O receptor PHP agora possui ramo v2 isolado em partners-event-v2.php, com validação do payload e escrita transacional de comissão, snapshot e crédito no ledger. A afirmação anterior de que o receptor ainda era totalmente legado deve ser lida como estado anterior à Etapa 37. O Hub ainda mantém PARTNERS_FINANCIAL_V2_ENABLED=false: o receptor foi desenvolvido e testado em SQLite descartável, mas não houve teste ponta a ponta remoto nem ativação do envio. Refunds parciais, chargebacks, carteira pós-saída e payout via ledger continuam pendentes.
