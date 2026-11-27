-- crm_config passa a aceitar as seções do Documenso e da automação de adesão.
alter table public.crm_config drop constraint if exists crm_config_chave_check;
alter table public.crm_config add constraint crm_config_chave_check
  check (chave = any (array['autentique','evolution','resend','asaas','contrato','documenso','automacao']));
