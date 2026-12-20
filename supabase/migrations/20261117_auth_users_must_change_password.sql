-- Migracao versionada (ETAPA 5 - P6): troca obrigatoria de senha no primeiro acesso.
--
-- Adiciona coluna must_change_password em auth.users. Usuarios criados via checkout
-- de teste recebem must_change_password = true; o login retorna o flag
-- mustChangePassword para que o frontend force a redefinicao antes de liberar o painel.
--
-- Nao executa em produção sem homologacao. Nao insere senha padrão compartilhada:
-- a senha provisória e gerada com entropia (generateTemporaryPassword) e enviada
-- apenas por WhatsApp (nenhum valor default fixo como 'mudar123').
ALTER TABLE auth.users
    ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMP WITH TIME ZONE;

CREATE INDEX IF NOT EXISTS idx_auth_users_must_change_password
    ON auth.users(must_change_password)
    WHERE must_change_password = TRUE;
