-- =====================================================================
-- Nutridot · Passo 17 · Grammi diversi solo per un ordine
-- Al momento dell'ordine il cliente può cambiare i grammi di quel pasto
-- (es. ha fame di più perché ha saltato un pasto), senza toccare il piatto salvato.
-- - order_items.plan_grams: i grammi del piano, per confronto (vuoto negli ordini vecchi)
-- - place_meal accetta p_grams = {"id riga": grammi}: tra metà e doppio del piano, max 1000 g
-- - se i grammi cambiano, l'ordine non porta il bollino "Verificato dal nutrizionista"
-- - il nutrizionista vede anche i grammi del piano nel riepilogo ordini
-- Da incollare nell'SQL Editor di Supabase e premere "Run" (una volta sola).
-- =====================================================================

-- 1. Grammi del piano, accanto a quelli ordinati
alter table public.order_items
  add column if not exists plan_grams integer check (plan_grams between 1 and 1000);

-- 2. Nuovo ordine con grammi personalizzati (stesse regole di prima, più i grammi)
drop function if exists public.place_meal(uuid, date, boolean, jsonb);

create function public.place_meal(
  p_template        uuid,
  p_pickup          date,
  p_ack_unverified  boolean,
  p_parts           jsonb,
  p_grams           jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me         uuid := (select auth.uid());
  v_profile    public.profiles;
  v_tpl        public.meal_templates;
  v_basket     uuid := gen_random_uuid();
  v_part       record;
  v_all        uuid[] := '{}';
  v_fee        integer;
  v_allergens  text[];
  v_unverified boolean;
  v_conflict   text[];
  v_intol      text[];
  v_price      integer;
  v_order      uuid;
  v_g          jsonb := coalesce(p_grams, '{}'::jsonb);
  v_changed    boolean := false;
begin
  select * into v_profile from public.profiles where id = v_me;
  if v_profile.id is null or v_profile.role <> 'cliente' or not v_profile.active
     or v_profile.privacy_consent_at is null then
    raise exception 'Solo un cliente attivo può ordinare';
  end if;

  select * into v_tpl from public.meal_templates
   where id = p_template and patient_id = v_me and active;
  if not found then
    raise exception 'Pasto tipo non valido';
  end if;

  if p_pickup > public.rome_today() + 14 then
    raise exception 'Puoi ordinare al massimo 14 giorni prima';
  end if;
  if not public.order_window_open(p_pickup) then
    raise exception 'Orario limite superato';
  end if;

  if jsonb_typeof(p_parts) <> 'array' or jsonb_array_length(p_parts) not between 1 and 5 then
    raise exception 'Parti del pasto non valide';
  end if;

  if exists (
    select 1 from public.orders
     where client_id = v_me and pickup_date = p_pickup
       and meal_slot = v_tpl.meal_slot and status <> 'annullato'
  ) then
    raise exception 'Hai già un ordine per questo pasto in quel giorno';
  end if;

  -- Tutte le righe assegnate: nessun doppione, tutte del pasto
  for v_part in
    select (e->>'kitchen_id')::uuid as kitchen_id,
           array(select (x)::uuid from jsonb_array_elements_text(e->'items') x) as items
      from jsonb_array_elements(p_parts) e
  loop
    if cardinality(v_part.items) = 0 then
      raise exception 'Parti del pasto non valide';
    end if;
    v_all := v_all || v_part.items;
  end loop;

  if cardinality(v_all) <> (select count(distinct x) from unnest(v_all) x)
     or exists (
       select 1 from unnest(v_all) x
        where not exists (select 1 from public.meal_template_items i
                           where i.id = x and i.template_id = p_template)
     ) then
    raise exception 'Parti del pasto non valide';
  end if;

  -- Ogni riga fissa presente; una sola riga per ogni gruppo di alternative
  if exists (
    select 1 from public.meal_template_items i
     where i.template_id = p_template and i.choice_group is null and not (i.id = any(v_all))
  ) or exists (
    select 1
      from (select distinct choice_group from public.meal_template_items
             where template_id = p_template and choice_group is not null) g
     where (select count(*) from public.meal_template_items i
             where i.template_id = p_template and i.choice_group = g.choice_group
               and i.id = any(v_all)) <> 1
  ) then
    raise exception 'Scelta delle alternative non valida';
  end if;

  -- Una parte per punto vendita
  if (select count(distinct (e->>'kitchen_id')) from jsonb_array_elements(p_parts) e)
     <> jsonb_array_length(p_parts) then
    raise exception 'Parti del pasto non valide';
  end if;

  -- Grammi cambiati solo per questo ordine: {"id riga": grammi}.
  -- Solo righe scelte, numeri interi, tra la metà e il doppio del piano (max 1000 g).
  if jsonb_typeof(v_g) <> 'object' then
    raise exception 'Grammi non validi';
  end if;
  if exists (
    select 1 from jsonb_each(v_g) e
     where e.key !~ '^[0-9a-fA-F-]{36}$'
        or not (e.key::uuid = any(v_all))
        or jsonb_typeof(e.value) <> 'number'
        or (e.value)::numeric <> trunc((e.value)::numeric)
  ) then
    raise exception 'Grammi non validi';
  end if;
  if exists (
    select 1 from jsonb_each(v_g) e
      join public.meal_template_items i on i.id = e.key::uuid
     where (e.value)::integer < greatest(1, ceil(i.grams / 2.0))
        or (e.value)::integer > least(1000, i.grams * 2)
  ) then
    raise exception 'Grammi fuori misura';
  end if;
  v_changed := exists (
    select 1 from jsonb_each(v_g) e
      join public.meal_template_items i on i.id = e.key::uuid
     where (e.value)::integer <> i.grams
  );

  -- Controlli e inserimento, punto vendita per punto vendita
  for v_part in
    select (e->>'kitchen_id')::uuid as kitchen_id,
           array(select (x)::uuid from jsonb_array_elements_text(e->'items') x) as items
      from jsonb_array_elements(p_parts) e
  loop
    select fixed_fee_cents into v_fee from public.kitchens where id = v_part.kitchen_id and active;
    if not found then
      raise exception 'Gastronomia non disponibile';
    end if;

    if exists (
      select 1
        from public.meal_template_items i
        left join public.kitchen_bases kb on kb.base_id = i.base_id and kb.kitchen_id = v_part.kitchen_id
       where i.id = any(v_part.items)
         and (kb.id is null or not kb.available or kb.price_per_kg_cents is null)
    ) then
      raise exception 'Pasto non disponibile in questa gastronomia';
    end if;

    select coalesce(array_agg(distinct a order by a), '{}')
      into v_allergens
      from public.meal_template_items i
      join public.kitchen_bases kb on kb.base_id = i.base_id and kb.kitchen_id = v_part.kitchen_id
      cross join lateral unnest(kb.allergens) as a
     where i.id = any(v_part.items);

    select bool_or(not kb.allergens_declared)
      into v_unverified
      from public.meal_template_items i
      join public.kitchen_bases kb on kb.base_id = i.base_id and kb.kitchen_id = v_part.kitchen_id
     where i.id = any(v_part.items);

    v_conflict := array(select unnest(v_allergens) intersect select unnest(v_profile.allergies));
    if cardinality(v_conflict) > 0 then
      raise exception 'Allergene bloccato: %', array_to_string(v_conflict, ', ');
    end if;

    if v_unverified and not coalesce(p_ack_unverified, false) then
      raise exception 'Conferma allergeni non verificati';
    end if;

    v_intol := array(select unnest(v_allergens) intersect select unnest(v_profile.intolerances));

    select round(sum(coalesce((v_g->>i.id::text)::integer, i.grams) * kb.price_per_kg_cents) / 1000.0)::integer + v_fee
      into v_price
      from public.meal_template_items i
      join public.kitchen_bases kb on kb.base_id = i.base_id and kb.kitchen_id = v_part.kitchen_id
     where i.id = any(v_part.items);

    insert into public.orders
      (client_id, kitchen_id, meal_template_id, template_name, meal_slot, pickup_date,
       price_cents, fixed_fee_cents, allergens, allergens_unverified, unverified_ack,
       intolerance_warning, basket_id)
    values
      (v_me, v_part.kitchen_id, p_template, v_tpl.name, v_tpl.meal_slot, p_pickup,
       v_price, v_fee, v_allergens, coalesce(v_unverified, false),
       coalesce(v_unverified, false) and coalesce(p_ack_unverified, false), v_intol, v_basket)
    returning id into v_order;

    -- Grammi diversi dal piano: l'ordine non porta il bollino "Verificato"
    if v_changed then
      update public.orders set dish_checked = false where id = v_order;
    end if;

    insert into public.order_items
      (order_id, base_id, base_name, category, grams, plan_grams, price_per_kg_cents, allergens, allergens_declared)
    select v_order, b.id, b.name, b.category, coalesce((v_g->>i.id::text)::integer, i.grams), i.grams, kb.price_per_kg_cents, kb.allergens, kb.allergens_declared
      from public.meal_template_items i
      join public.bases b on b.id = i.base_id
      join public.kitchen_bases kb on kb.base_id = i.base_id and kb.kitchen_id = v_part.kitchen_id
     where i.id = any(v_part.items);
  end loop;

  return v_basket;
end;
$$;

revoke all on function public.place_meal(uuid, date, boolean, jsonb, jsonb) from public, anon;
grant execute on function public.place_meal(uuid, date, boolean, jsonb, jsonb) to authenticated;

-- 3. Riepilogo per il nutrizionista: anche i grammi del piano
create or replace function public.patient_orders(p_patient uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not public.is_my_patient(p_patient) then null
    when not coalesce((select p.share_orders from public.profiles p where p.id = p_patient), false)
      then jsonb_build_object('shared', false, 'rows', '[]'::jsonb)
    else jsonb_build_object(
      'shared', true,
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'date', o.pickup_date, 'slot', o.meal_slot, 'basket', o.basket_id,
                 'base', i.base_name, 'category', i.category, 'grams', i.grams, 'plan_grams', i.plan_grams)
               order by o.pickup_date desc, o.meal_slot)
        from public.orders o
        join public.order_items i on i.order_id = o.id
        where o.client_id = p_patient
          and o.status = 'ritirato'
          and o.pickup_date >= current_date - 90
      ), '[]'::jsonb))
  end;
$$;
revoke all on function public.patient_orders(uuid) from public, anon;
grant execute on function public.patient_orders(uuid) to authenticated;
