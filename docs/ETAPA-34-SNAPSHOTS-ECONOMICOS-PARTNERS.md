# Etapa 34 — Snapshots econômicos imutáveis no checkout

**Data:** 17/12/2026  
**Estado:** código local implementado e testado; migration não aplicada; integração financeira v2 desativada.

## Objetivo
Preservar as condições econômicas da indicação no momento da contratação, sem depender de preço atual do catálogo, cookie, externalReference textual ou estado futuro do afiliado.

## Alterações
- Migration `20261217_alllogic_partners_pricing_snapshots.sql` adiciona valor original/elegível, taxa em basis points, moeda, JSON versionado, hash SHA-256 e data de captura à tabela `affiliate_payment_refs`.
- Constraint valida completude e consistência; referências históricas sem snapshot permanecem explicitamente legadas.
- Trigger bloqueia UPDATE/DELETE; novas cobranças devem gerar novos registros imutáveis.
- `affiliate-referral.ts` calcula snapshot e hash determinístico.
- Checkout principal passa o valor efetivamente calculado no servidor para assinatura cartão, PIX e boleto.
- Checkout de upgrade passa `expectedValue`, calculado a partir do catálogo server-side.
- Taxas codificadas conforme políticas aprovadas: SaaS 20%, hospedagem 20%, website 20%, custom 10%.
- Ciclo anual registra o total anual cobrado. O snapshot inicial não substitui snapshots por parcela futura.

## Validação
- Suíte focada: 72/72 testes em cinco arquivos.
- `npx tsc --noEmit`: aprovado.
- `npm run build`: aprovado.
- `git diff --check`: aprovado.
- Não há cliente PostgreSQL local disponível; a migration não foi aplicada/testada contra banco real.

## Limitações explícitas
- Snapshot atual é por referência inicial Asaas; ainda não existe registro individual por cobrança/parcela futura.
- Planos são tratados como valor integral elegível; rateio de pacotes mistos, itens de terceiros, descontos individualizados e exclusões ainda não existem no checkout.
- Falha ao persistir referência depois de criar cobrança/assinatura no Asaas não cancela o objeto financeiro já criado; exige reconciliação antes de habilitar o programa.
- Webhook ainda não consome o snapshot e receptor PHP ainda não recebe contrato v2.
- Nenhuma migration remota, webhook real, produção, restart, commit, push ou deploy foi executado.
