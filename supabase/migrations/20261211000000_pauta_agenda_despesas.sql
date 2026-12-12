-- Pauta e agenda (eventos com orçamento votado pelos associados) + despesas da associação.
-- Saldo único: contribuições recebidas − despesas. Evento aprovado reserva o que falta gastar dele.

-- ---------- Perfis: Diretoria (peso 3 no voto) e função financeira (lança despesas) ----------
alter table public.companies add column if not exists diretoria boolean not null default false;
alter table public.companies add column if not exists funcao_financeira boolean not null default false;

-- superadmin ou admin
create or replace function public.is_gestor() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from companies where auth_user_id = auth.uid() and (user_type = 'superadmin' or is_admin));
$$;
-- superadmin, ou admin com função financeira
create or replace function public.is_financeiro() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from companies where auth_user_id = auth.uid()
    and (user_type = 'superadmin' or (is_admin and funcao_financeira)));
$$;

create or replace function public.companies_protect() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    if (new.is_admin or new.user_type in ('superadmin', 'mediador')) and not public.is_root() then
      raise exception 'Apenas o superadmin pode criar perfis de administração.';
    end if;
    if (new.diretoria or new.funcao_financeira) and not public.is_root() then
      raise exception 'Apenas o superadmin pode criar perfis de administração.';
    end if;
    return new;
  end if;
  if (new.is_admin is distinct from old.is_admin) or (new.user_type is distinct from old.user_type)
     or (new.funcao_financeira is distinct from old.funcao_financeira) then
    if not public.is_root() then
      raise exception 'Apenas o superadmin pode alterar perfis de administração.';
    end if;
  end if;
  if new.diretoria is distinct from old.diretoria and not public.is_gestor() then
    raise exception 'Apenas administradores atribuem a Diretoria.';
  end if;
  if not public.is_staff() and (
       new.status_associado is distinct from old.status_associado
    or new.plano_id is distinct from old.plano_id
    or new.matricula is distinct from old.matricula
    or new.data_adesao is distinct from old.data_adesao
    or new.observacoes_crm is distinct from old.observacoes_crm
    or new.crm_habilitado is distinct from old.crm_habilitado
    or new.cnpj is distinct from old.cnpj
    or new.auth_user_id is distinct from old.auth_user_id) then
    raise exception 'Somente a equipe da FPGD altera dados de associação.';
  end if;
  return new;
end $$;

-- ---------- Agenda ----------
create table if not exists public.agenda_eventos (
  id uuid primary key default gen_random_uuid(),
  titulo text not null check (length(trim(titulo)) > 0),
  descricao text,
  local text,
  data_evento timestamptz not null,
  votacao_ate timestamptz not null,
  orcamento numeric(12,2) not null default 0 check (orcamento >= 0),
  imagem_url text,
  destaque boolean not null default false,
  status text not null default 'ativo' check (status in ('ativo', 'cancelado')),
  criado_por uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (votacao_ate <= data_evento)
);
create unique index if not exists agenda_um_destaque on public.agenda_eventos (destaque) where destaque;
create index if not exists agenda_eventos_data on public.agenda_eventos (data_evento);

-- marcar um destaque desmarca o anterior
create or replace function public.agenda_destaque_unico() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.destaque then
    update agenda_eventos set destaque = false where destaque and id <> new.id;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists tr_agenda_destaque on public.agenda_eventos;
create trigger tr_agenda_destaque before insert or update on public.agenda_eventos
  for each row execute function public.agenda_destaque_unico();

alter table public.agenda_eventos enable row level security;
drop policy if exists "Logados veem a agenda" on public.agenda_eventos;
create policy "Logados veem a agenda" on public.agenda_eventos for select to authenticated using (true);
drop policy if exists "Gestores mantêm a agenda" on public.agenda_eventos;
create policy "Gestores mantêm a agenda" on public.agenda_eventos for all to authenticated
  using (public.is_gestor()) with check (public.is_gestor());

create table if not exists public.agenda_votos (
  evento_id uuid not null references public.agenda_eventos(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  voto boolean not null,           -- true = sim (manter), false = não
  peso smallint not null check (peso in (1, 3)),
  autor uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (evento_id, company_id)
);
alter table public.agenda_votos enable row level security;
-- leitura e escrita só pelas funções abaixo (placar agregado e voto validado)
drop policy if exists "Equipe vê os votos" on public.agenda_votos;
create policy "Equipe vê os votos" on public.agenda_votos for select to authenticated using (public.is_staff());

-- ---------- Despesas ----------
create table if not exists public.despesas (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('avulsa', 'pix')),
  descricao text not null check (length(trim(descricao)) > 0),
  categoria text,
  valor numeric(12,2) not null check (valor > 0),
  data_pagamento date not null default (now() at time zone 'America/Fortaleza')::date,
  evento_id uuid references public.agenda_eventos(id) on delete set null,
  -- pago: saiu do caixa; pendente: Pix em processamento/aguardando autorização (já conta no saldo);
  -- falhou/cancelado: não conta
  status text not null default 'pago' check (status in ('pago', 'pendente', 'falhou', 'cancelado')),
  pix_destino text,
  asaas_transfer_id text unique,
  asaas_status text,
  asaas_ambiente text,
  observacao text,
  lancado_por uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists despesas_evento on public.despesas (evento_id);
alter table public.despesas enable row level security;
drop policy if exists "Equipe vê despesas" on public.despesas;
create policy "Equipe vê despesas" on public.despesas for select to authenticated using (public.is_staff());
drop policy if exists "Financeiro lança despesa avulsa" on public.despesas;
create policy "Financeiro lança despesa avulsa" on public.despesas for insert to authenticated
  with check (public.is_financeiro() and tipo = 'avulsa' and lancado_por = auth.uid());
drop policy if exists "Financeiro corrige despesa avulsa" on public.despesas;
create policy "Financeiro corrige despesa avulsa" on public.despesas for update to authenticated
  using (public.is_financeiro() and tipo = 'avulsa') with check (public.is_financeiro() and tipo = 'avulsa');

-- ---------- Saldo da associação ----------
-- Despesa conta se é avulsa (pago) ou Pix do ambiente atual do Asaas (pago/pendente).
create or replace function public.saldo_associacao() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  amb text := public.asaas_ambiente_atual();
  receitas numeric; gastos numeric; reservado numeric;
begin
  if not exists (select 1 from companies where auth_user_id = auth.uid()
                 and user_type in ('integrador', 'superadmin', 'mediador')) then
    raise exception 'Acesso restrito aos associados.';
  end if;
  select coalesce(sum(coalesce(valor_liquido, valor)), 0) into receitas from cobrancas
   where status in ('RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH') and (origem = 'manual' or asaas_ambiente = amb);
  select coalesce(sum(valor), 0) into gastos from despesas
   where (tipo = 'avulsa' and status = 'pago') or (tipo = 'pix' and status in ('pago', 'pendente') and asaas_ambiente = amb);
  select coalesce(sum(r.restante), 0) into reservado from public.agenda_situacao() r where r.resultado = 'aprovado';
  return jsonb_build_object('receitas', receitas, 'despesas', gastos, 'saldo', receitas - gastos,
    'reservado', reservado, 'disponivel', greatest(0, receitas - gastos - reservado));
end $$;

-- Situação de cada evento ativo: placar ponderado, resultado, gasto vinculado e o que ainda falta gastar.
create or replace function public.agenda_situacao()
returns table (evento_id uuid, peso_sim int, peso_nao int, votos int, resultado text, gasto numeric, restante numeric)
language sql stable security definer set search_path = public as $$
  with amb as (select public.asaas_ambiente_atual() a),
  v as (select evento_id, sum(case when voto then peso else 0 end)::int s, sum(case when voto then 0 else peso end)::int n, count(*)::int t
        from agenda_votos group by evento_id),
  g as (select evento_id, sum(valor) gasto from despesas, amb
        where evento_id is not null and ((tipo = 'avulsa' and status = 'pago') or (tipo = 'pix' and status in ('pago','pendente') and asaas_ambiente = amb.a))
        group by evento_id)
  select e.id, coalesce(v.s, 0), coalesce(v.n, 0), coalesce(v.t, 0),
    case when now() < e.votacao_ate then 'em_votacao'
         when coalesce(v.s, 0) > coalesce(v.n, 0) then 'aprovado' else 'reprovado' end,
    coalesce(g.gasto, 0), greatest(0, e.orcamento - coalesce(g.gasto, 0))
  from agenda_eventos e left join v on v.evento_id = e.id left join g on g.evento_id = e.id
  where e.status = 'ativo';
$$;
revoke all on function public.agenda_situacao() from public, anon, authenticated;

-- Painel da agenda: saldo + eventos com placar, meu voto e cobertura do orçamento.
-- Aprovados são cobertos pelo saldo em ordem de data (reserva parcial se não houver saldo).
create or replace function public.agenda_painel() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me record; saldo jsonb; livre numeric; caixa numeric; ev record; cob numeric; out jsonb := '[]'::jsonb;
begin
  select id, status_associado, diretoria, user_type into me from companies where auth_user_id = auth.uid();
  if me.id is null or me.user_type not in ('integrador', 'superadmin', 'mediador') then
    raise exception 'Acesso restrito aos associados.';
  end if;
  saldo := public.saldo_associacao();
  caixa := greatest(0, (saldo->>'saldo')::numeric);
  livre := (saldo->>'disponivel')::numeric;
  for ev in
    select e.*, s.peso_sim, s.peso_nao, s.votos, s.resultado, s.gasto, s.restante,
           (select voto from agenda_votos x where x.evento_id = e.id and x.company_id = me.id) meu_voto
      from agenda_eventos e join public.agenda_situacao() s on s.evento_id = e.id
     order by (s.resultado = 'aprovado') desc, e.data_evento
  loop
    if ev.resultado = 'aprovado' then
      cob := least(ev.restante, caixa); caixa := caixa - cob;
    else
      cob := least(ev.restante, livre);
    end if;
    out := out || jsonb_build_object(
      'id', ev.id, 'titulo', ev.titulo, 'descricao', ev.descricao, 'local', ev.local,
      'data_evento', ev.data_evento, 'votacao_ate', ev.votacao_ate, 'orcamento', ev.orcamento,
      'imagem_url', ev.imagem_url, 'destaque', ev.destaque,
      'peso_sim', ev.peso_sim, 'peso_nao', ev.peso_nao, 'votos', ev.votos, 'resultado', ev.resultado,
      'gasto', ev.gasto, 'coberto', ev.gasto + cob, 'meta', greatest(0, ev.restante - cob), 'meu_voto', ev.meu_voto);
  end loop;
  return jsonb_build_object('saldo', saldo, 'eventos', out,
    'eu', jsonb_build_object('pode_votar', me.status_associado = 'ativo', 'peso', case when me.diretoria then 3 else 1 end,
                             'diretoria', me.diretoria, 'status', me.status_associado));
end $$;

-- Voto: só associado ativo, enquanto a votação está aberta. Peso 3 para a Diretoria. Pode trocar até o prazo.
create or replace function public.agenda_votar(p_evento uuid, p_voto boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me record; ev record;
begin
  select id, status_associado, diretoria into me from companies where auth_user_id = auth.uid();
  if me.id is null then raise exception 'Empresa não encontrada para este login.'; end if;
  if me.status_associado is distinct from 'ativo' then
    raise exception 'Só associados ativos votam nas pautas.';
  end if;
  select * into ev from agenda_eventos where id = p_evento;
  if ev.id is null or ev.status <> 'ativo' then raise exception 'Evento não encontrado.'; end if;
  if now() >= ev.votacao_ate then raise exception 'A votação deste evento já foi encerrada.'; end if;
  insert into agenda_votos (evento_id, company_id, voto, peso, autor)
  values (p_evento, me.id, p_voto, case when me.diretoria then 3 else 1 end, auth.uid())
  on conflict (evento_id, company_id) do update
    set voto = excluded.voto, peso = excluded.peso, autor = excluded.autor, updated_at = now();
end $$;

revoke all on function public.saldo_associacao() from public, anon;
revoke all on function public.agenda_painel() from public, anon;
revoke all on function public.agenda_votar(uuid, boolean) from public, anon;
grant execute on function public.saldo_associacao() to authenticated;
grant execute on function public.agenda_painel() to authenticated;
grant execute on function public.agenda_votar(uuid, boolean) to authenticated;

-- ---------- Imagens da agenda ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('agenda', 'agenda', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
drop policy if exists "Gestores enviam imagens da agenda" on storage.objects;
create policy "Gestores enviam imagens da agenda" on storage.objects for insert to authenticated
  with check (bucket_id = 'agenda' and public.is_gestor());
drop policy if exists "Gestores trocam imagens da agenda" on storage.objects;
create policy "Gestores trocam imagens da agenda" on storage.objects for update to authenticated
  using (bucket_id = 'agenda' and public.is_gestor());
drop policy if exists "Gestores apagam imagens da agenda" on storage.objects;
create policy "Gestores apagam imagens da agenda" on storage.objects for delete to authenticated
  using (bucket_id = 'agenda' and public.is_gestor());

-- Token do webhook de transferências (Pix de despesas) fica em crm_config, fora das telas.
alter table public.crm_config drop constraint if exists crm_config_chave_check;
alter table public.crm_config add constraint crm_config_chave_check
  check (chave in ('autentique', 'evolution', 'resend', 'asaas', 'contrato', 'documenso', 'automacao', 'despesas'));
