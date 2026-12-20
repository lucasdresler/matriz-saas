-- Migracao versionada (ETAPA 5 - P3): snapshot do valor esperado na intencao de checkout.
-- Registra o valor (e moeda/ciclo) vigente no momento da contratacao, de modo que a
-- validacao do webhook compare o valor pago com o preço imutável da intenção e não
-- com o preço corrente de SAAS_PLANS (que pode mudar entre a criacao e o pagamento).
ALTER TABLE public.agillex_checkout_intents
    ADD COLUMN IF NOT EXISTS expected_value NUMERIC(12,2),
    ADD COLUMN IF NOT EXISTS expected_currency VARCHAR(3) NOT NULL DEFAULT 'BRL';

-- Comentário: expected_value deve ser preenchido no criação da intenção com o preço
-- do plano para o ciclo de cobrança escolhido (priceMonthly ou annualTotal).
-- O webhook Asaas valida payment.value contra esta coluna (trial-upgrade.ts).
