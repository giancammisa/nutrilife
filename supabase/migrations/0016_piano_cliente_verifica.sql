-- =====================================================================
-- NutriLife · Passo 16 · Il cliente carica il piano, il nutrizionista verifica
-- - Tutti i piatti nuovi sono DEL CLIENTE (nutritionist_id vuoto), anche quelli
--   creati dal nutrizionista dal piano dieta.
-- - Il nutrizionista collegato può VERIFICARE un piatto del suo paziente
--   (bollino "Verificato dal nutrizionista") senza diventarne il proprietario.
-- - Se il piatto cambia (basi, grammi, alternative, momento) la verifica decade:
--   lo fa il database, non si può aggirare dall'app.
-- - Ogni ordine si ricorda se il piatto in quel momento era verificato.
-- - Il cliente può scollegare il suo nutrizionista (uno solo per cliente).
-- Da incollare nell'SQL Editor di Supabase e premere "Run" (una volta sola).
-- =====================================================================

-- 1. Verifica sul piatto: chi e quando. Le scrive solo il database.
alter table public.meal_templates
  add column if not exists checked_by uuid references public.profiles (id) on delete set null,
  add column if not exists checked_at timestamptz;

-- Il cliente inserisce i piatti solo con le colonne "normali" (mai la verifica).
revoke insert on public.meal_templates from authenticated;
grant insert (patient_id, nutritionist_id, name, meal_slot, notes, active) on public.meal_templates to authenticated;
-- (l'update era già limitato a name, meal_slot, notes, active: la verifica resta fuori)

-- 2. La verifica decade quando il piatto cambia
create or replace function public.dish_uncheck_on_items()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and new.base_id = old.base_id
     and new.grams = old.grams
     and new.choice_group is not distinct from old.choice_group
     and new.template_id = old.template_id then
    return null;
  end if;
  update public.meal_templates
     set checked_by = null, checked_at = null
   where id in (coalesce(new.template_id, old.template_id), old.template_id)
     and checked_at is not null;
  return null;
end;
$$;

drop trigger if exists meal_template_items_uncheck on public.meal_template_items;
create trigger meal_template_items_uncheck
  after insert or update or delete on public.meal_template_items
  for each row execute function public.dish_uncheck_on_items();

create or replace function public.dish_uncheck_on_slot()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.meal_slot is distinct from old.meal_slot then
    new.checked_by := null;
    new.checked_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists meal_templates_uncheck on public.meal_templates;
create trigger meal_templates_uncheck
  before update on public.meal_templates
  for each row execute function public.dish_uncheck_on_slot();

revoke execute on function public.dish_uncheck_on_items() from public, anon, authenticated;
revoke execute on function public.dish_uncheck_on_slot() from public, anon, authenticated;

-- 3. Crea piatti dal piano dieta (proposta AI già rivista da una persona).
--    Può chiamarla il cliente per sé, oppure il suo nutrizionista collegato.
--    I piatti sono sempre del cliente; se li crea il nutrizionista nascono già verificati.
--    Tutto o niente: se un piatto non va bene non si crea nessun piatto.
create or replace function public.create_dishes_from_plan(p_patient uuid, p_meals jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me     uuid := (select auth.uid());
  v_by_nut boolean;
  v_meal   jsonb;
  v_item   jsonb;
  v_name   text;
  v_slot   text;
  v_tpl    uuid;
  v_group  integer;
  v_grams  integer;
  v_base   uuid;
  v_count  integer := 0;
begin
  if v_me is null then
    raise exception 'Accesso richiesto';
  end if;
  if p_patient = v_me and public.current_role_is('cliente') then
    v_by_nut := false;
  elsif public.is_my_patient(p_patient) then
    v_by_nut := true;
  else
    raise exception 'Non autorizzato';
  end if;

  if jsonb_typeof(p_meals) <> 'array' or jsonb_array_length(p_meals) = 0 or jsonb_array_length(p_meals) > 12 then
    raise exception 'Piatti non validi';
  end if;

  for v_meal in select * from jsonb_array_elements(p_meals) loop
    v_name := trim(coalesce(v_meal->>'name', ''));
    v_slot := v_meal->>'slot';
    if char_length(v_name) not between 1 and 60 or v_slot not in ('pranzo', 'cena') then
      raise exception 'Piatto non valido: nome o momento';
    end if;
    if jsonb_typeof(v_meal->'items') <> 'array' or jsonb_array_length(v_meal->'items') = 0
       or jsonb_array_length(v_meal->'items') > 30 then
      raise exception 'Piatto non valido: basi';
    end if;

    insert into public.meal_templates (patient_id, nutritionist_id, name, meal_slot)
    values (p_patient, null, v_name, v_slot::public.meal_slot)
    returning id into v_tpl;

    for v_item in select * from jsonb_array_elements(v_meal->'items') loop
      v_base  := (v_item->>'base_id')::uuid;
      v_grams := (v_item->>'grams')::integer;
      v_group := nullif(v_item->>'choice_group', '')::integer;
      if not exists (select 1 from public.bases b where b.id = v_base and b.active) then
        raise exception 'Base non valida';
      end if;
      if v_grams is null or v_grams not between 1 and 1000 then
        raise exception 'Grammi non validi';
      end if;
      if v_group is not null and v_group not between 1 and 50 then
        raise exception 'Alternative non valide';
      end if;
      insert into public.meal_template_items (template_id, base_id, grams, choice_group)
      values (v_tpl, v_base, v_grams, v_group);
    end loop;

    if v_by_nut then
      update public.meal_templates set checked_by = v_me, checked_at = now() where id = v_tpl;
    end if;
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.create_dishes_from_plan(uuid, jsonb) from public, anon;
grant execute on function public.create_dishes_from_plan(uuid, jsonb) to authenticated;

-- 4. Il nutrizionista collegato verifica (o toglie la verifica a) un piatto del paziente
create or replace function public.set_dish_checked(p_template uuid, p_checked boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tpl public.meal_templates;
begin
  select * into v_tpl from public.meal_templates where id = p_template for update;
  if not found or v_tpl.nutritionist_id is not null or not v_tpl.active
     or not public.is_my_patient(v_tpl.patient_id) then
    raise exception 'Non autorizzato';
  end if;
  if coalesce(p_checked, false) then
    if not exists (select 1 from public.meal_template_items where template_id = p_template) then
      raise exception 'Piatto vuoto';
    end if;
    update public.meal_templates set checked_by = (select auth.uid()), checked_at = now() where id = p_template;
  else
    update public.meal_templates set checked_by = null, checked_at = null where id = p_template;
  end if;
end;
$$;

revoke all on function public.set_dish_checked(uuid, boolean) from public, anon;
grant execute on function public.set_dish_checked(uuid, boolean) to authenticated;

-- 5. L'ordine si ricorda se il piatto era verificato al momento dell'ordine
alter table public.orders add column if not exists dish_checked boolean not null default false;

create or replace function public.orders_set_dish_checked()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.dish_checked := exists (
    select 1 from public.meal_templates t
    where t.id = new.meal_template_id and t.checked_at is not null
  );
  return new;
end;
$$;

drop trigger if exists orders_dish_checked on public.orders;
create trigger orders_dish_checked
  before insert on public.orders
  for each row execute function public.orders_set_dish_checked();

revoke execute on function public.orders_set_dish_checked() from public, anon, authenticated;

-- 6. Il cliente scollega il suo nutrizionista.
--    La condivisione degli ordini si spegne, così un nuovo nutrizionista non li vede senza un nuovo sì.
--    Le verifiche già fatte e i Gold restano (erano veri quando sono stati dati).
create or replace function public.unlink_my_nutritionist()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null or not public.current_role_is('cliente') then
    raise exception 'Non autorizzato';
  end if;
  delete from public.nutritionist_patients where patient_id = v_me;
  update public.profiles set share_orders = false where id = v_me;
end;
$$;

revoke all on function public.unlink_my_nutritionist() from public, anon;
grant execute on function public.unlink_my_nutritionist() to authenticated;
