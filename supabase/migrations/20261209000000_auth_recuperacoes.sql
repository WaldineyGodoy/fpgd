-- Controle de envio da recuperação de senha própria (Edge Function auth-recuperar).
-- Só service role: sem policies e sem grants para anon/authenticated.
create table if not exists auth_recuperacoes (
  id bigint generated always as identity primary key,
  email text not null,
  enviado_em timestamptz not null default now()
);
create index if not exists auth_recuperacoes_email_idx on auth_recuperacoes(email, enviado_em desc);
alter table auth_recuperacoes enable row level security;
revoke all on table auth_recuperacoes from anon, authenticated;
