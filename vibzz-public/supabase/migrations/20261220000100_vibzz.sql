-- Apply to the dedicated Vibzz project. Only the site Worker can read call data.
begin;
create table public.vibzz_profiles (
  uid uuid primary key references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 32),
  role text not null check (role in ('NORMAL','CELEBRITY','ORGANIZER')),
  created_at timestamptz not null default now()
);
create table public.vibzz_lobby (
  id smallint primary key check (id=1),
  revision bigint not null default 1,
  state jsonb not null check (jsonb_typeof(state->'users')='array')
);
insert into public.vibzz_lobby(id,state) values(1,'{"users":[]}');
alter table public.vibzz_profiles enable row level security;
alter table public.vibzz_lobby enable row level security;
revoke all on table public.vibzz_profiles, public.vibzz_lobby from public, anon, authenticated;
grant select, insert on public.vibzz_profiles to service_role;
grant select, update on public.vibzz_lobby to service_role;
commit;
