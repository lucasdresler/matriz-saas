-- Garante coluna enabled_modules em organizations para controle de módulos ativos no Hub e upgrades.
ALTER TABLE public.organizations
    ADD COLUMN IF NOT EXISTS enabled_modules TEXT[] DEFAULT NULL;
