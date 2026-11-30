-- Correção: o gatilho lia new.origem também em associado_financeiro (que não tem essa coluna),
-- e todo insert/upsert ali falhava. Agora a coluna só é lida em cobrancas.
create or replace function public.marca_asaas_ambiente() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.asaas_ambiente is not null then return new; end if;
  if tg_table_name = 'cobrancas' then
    if new.origem = 'asaas' then new.asaas_ambiente := public.asaas_ambiente_atual(); end if;
  else
    new.asaas_ambiente := public.asaas_ambiente_atual();
  end if;
  return new;
end $$;
