-- =====================================================================
-- Nutridot · Passo 18 · Pasto libero
-- Il cliente può ordinare un pasto fuori dai suoi piatti: sceglie le basi e i grammi
-- al momento. Dietro le quinte nasce un piatto "usa e getta" (spento subito dopo l'ordine,
-- quindi non compare tra i suoi piatti) oppure, se lo chiede, un piatto salvato.
-- Tutto o niente: se l'ordine non va, non resta nessun piatto.
-- Da incollare nell'SQL Editor di Supabase e premere "Run" (una volta sola).
-- =====================================================================

-- p_items = [{"base_id": "...", "grams": 120, "kitchen_id": "..."}, ...]
create or replace function public.place_free_meal(
  p_pickup          date,
  p_slot            public.meal_slot,
  p_ack_unverified  boolean,
  p_items           jsonb,
  p_save_name       text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me      uuid := (select auth.uid());
  v_name    text := nullif(btrim(coalesce(p_save_name, '')), '');
  v_tpl     uuid;
  v_parts   jsonb;
  v_basket  uuid;
begin
  if not public.current_role_is('cliente') then
    raise exception 'Solo un cliente attivo può ordinare';
  end if;

  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 12 then
    raise exception 'Pasto libero non valido';
  end if;
  if v_name is not null and char_length(v_name) > 60 then
    raise exception 'Pasto libero non valido';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_items) e
     where jsonb_typeof(e->'grams') <> 'number'
        or (e->>'grams')::numeric <> trunc((e->>'grams')::numeric)
        or (e->>'grams')::numeric not between 1 and 1000
        or coalesce(e->>'base_id', '') !~ '^[0-9a-fA-F-]{36}$'
        or coalesce(e->>'kitchen_id', '') !~ '^[0-9a-fA-F-]{36}$'
  ) then
    raise exception 'Pasto libero non valido';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_items) e
     where not exists (select 1 from public.bases b where b.id = (e->>'base_id')::uuid and b.active)
  ) or (select count(distinct e->>'base_id') from jsonb_array_elements(p_items) e) <> jsonb_array_length(p_items) then
    raise exception 'Pasto libero non valido';
  end if;

  -- Il piatto (attivo solo per il tempo dell'ordine, se non va salvato)
  insert into public.meal_templates (patient_id, nutritionist_id, name, meal_slot, active)
  values (v_me, null, coalesce(v_name, 'Pasto libero'), p_slot, true)
  returning id into v_tpl;

  insert into public.meal_template_items (template_id, base_id, grams)
  select v_tpl, (e->>'base_id')::uuid, (e->>'grams')::integer
    from jsonb_array_elements(p_items) e;

  -- Le parti per punto vendita, come le vuole place_meal
  select jsonb_agg(jsonb_build_object('kitchen_id', k.kitchen_id, 'items', k.items))
    into v_parts
    from (
      select e->>'kitchen_id' as kitchen_id, jsonb_agg(i.id::text) as items
        from jsonb_array_elements(p_items) e
        join public.meal_template_items i
          on i.template_id = v_tpl and i.base_id = (e->>'base_id')::uuid
       group by e->>'kitchen_id'
    ) k;

  v_basket := public.place_meal(v_tpl, p_pickup, p_ack_unverified, v_parts);

  if v_name is null then
    update public.meal_templates set active = false where id = v_tpl;
  end if;

  return v_basket;
end;
$$;

revoke all on function public.place_free_meal(date, public.meal_slot, boolean, jsonb, text) from public, anon;
grant execute on function public.place_free_meal(date, public.meal_slot, boolean, jsonb, text) to authenticated;
