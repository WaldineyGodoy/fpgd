-- Cada cobrança e cadastro financeiro guarda de qual ambiente do Asaas veio (sandbox/produção).
-- Ao trocar de ambiente, registros do outro ficam fora das telas e da automação.
alter table public.cobrancas add column if not exists asaas_ambiente text;
alter table public.associado_financeiro add column if not exists asaas_ambiente text;

-- Tudo o que existia até a ida para produção (28/11/2026) foi criado no sandbox.
update public.cobrancas set asaas_ambiente = 'sandbox' where asaas_ambiente is null and origem = 'asaas';
update public.associado_financeiro set asaas_ambiente = 'sandbox' where asaas_ambiente is null;

create or replace function public.asaas_ambiente_atual() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select valor->>'ambiente' from crm_config where chave = 'asaas'), 'sandbox');
$$;
create or replace function public.marca_asaas_ambiente() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.asaas_ambiente is null and (tg_table_name <> 'cobrancas' or new.origem = 'asaas') then
    new.asaas_ambiente := public.asaas_ambiente_atual();
  end if;
  return new;
end $$;
drop trigger if exists tr_cobrancas_ambiente on public.cobrancas;
create trigger tr_cobrancas_ambiente before insert on public.cobrancas for each row execute function public.marca_asaas_ambiente();
drop trigger if exists tr_financeiro_ambiente on public.associado_financeiro;
create trigger tr_financeiro_ambiente before insert on public.associado_financeiro for each row execute function public.marca_asaas_ambiente();
revoke all on function public.asaas_ambiente_atual() from public, anon;
grant execute on function public.asaas_ambiente_atual() to authenticated;
