-- Identidade única do cliente por CPF ou CNPJ (auth.users e public.organizations)
ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS cpf_cnpj VARCHAR(20);

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS cpf_cnpj VARCHAR(20);

CREATE UNIQUE INDEX IF NOT EXISTS idx_auth_users_cpf_cnpj_unique
  ON auth.users (cpf_cnpj)
  WHERE cpf_cnpj IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_organizations_cpf_cnpj_unique
  ON public.organizations (cpf_cnpj)
  WHERE cpf_cnpj IS NOT NULL AND slug <> 'alllogic';
