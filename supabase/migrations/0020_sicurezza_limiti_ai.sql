-- Nutridot · Passo 20 · Controllo di sicurezza: limite alle letture AI del piano dieta
-- Ogni lettura di un piano con l'AI costa. Senza limite, un bot (o un account rubato)
-- potrebbe caricare file all'infinito e far salire il conto.
-- Limiti: cliente 5 letture al giorno, nutrizionista 40, admin 40;
-- in tutto l'app al massimo 300 letture al giorno.
-- Da incollare nell'SQL Editor di Supabase e premere "Run" (una volta sola).

create table if not exists public.ai_usage (
  id          bigint generated always as identity primary key,
  profile_id  uuid not null references public.profiles (id) on delete cascade,
  used_at     timestamptz not null default now()
);
create index if not exists ai_usage_profile_idx on public.ai_usage (profile_id, used_at desc);
create index if not exists ai_usage_used_at_idx on public.ai_usage (used_at);

-- Nessuno la legge o la scrive dall'app: solo la funzione qui sotto.
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from anon, authenticated;

create or replace function public.take_ai_reading()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me    uuid := (select auth.uid());
  v_role  public.user_role;
  v_max   integer;
  v_mine  integer;
  v_all   integer;
begin
  select role into v_role from public.profiles where id = v_me and active;
  if v_role is null then
    raise exception 'Accesso richiesto';
  end if;
  v_max := case when v_role = 'cliente' then 5 else 40 end;

  -- Una richiesta alla volta, così il conteggio è sempre giusto
  perform pg_advisory_xact_lock(hashtext('nutridot_ai_usage'));

  select count(*) into v_mine from public.ai_usage
   where profile_id = v_me and used_at > now() - interval '24 hours';
  select count(*) into v_all from public.ai_usage
   where used_at > now() - interval '24 hours';
  if v_mine >= v_max or v_all >= 300 then
    return false;
  end if;

  insert into public.ai_usage (profile_id) values (v_me);
  -- Si tiene solo l'ultima settimana
  delete from public.ai_usage where used_at < now() - interval '7 days';
  return true;
end;
$$;

revoke all on function public.take_ai_reading() from public, anon;
grant execute on function public.take_ai_reading() to authenticated;
