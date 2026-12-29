begin;
create schema vibzz_private;
revoke all on schema vibzz_private from public;
create function vibzz_private.is_worker() returns boolean
language sql stable security invoker set search_path = pg_catalog as $fn$
  select encode(sha256(convert_to(current_setting('request.headers',true)::json->>'x-vibzz-worker','UTF8')),'hex') =
    '2a333f89bf4cacf6e6421716e348e59d56659a01ddec0ffe193291a29c4d9eb0';
$fn$;
revoke all on function vibzz_private.is_worker() from public;
grant usage on schema vibzz_private to anon;
grant execute on function vibzz_private.is_worker() to anon;
grant select,insert on public.vibzz_profiles to anon;
grant select,update on public.vibzz_lobby to anon;
create policy worker_read_profiles on public.vibzz_profiles for select to anon using ((select vibzz_private.is_worker()));
create policy worker_create_profiles on public.vibzz_profiles for insert to anon with check ((select vibzz_private.is_worker()));
create policy worker_read_lobby on public.vibzz_lobby for select to anon using ((select vibzz_private.is_worker()));
create policy worker_update_lobby on public.vibzz_lobby for update to anon using ((select vibzz_private.is_worker())) with check ((select vibzz_private.is_worker()));
commit;
