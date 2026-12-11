-- Nutridot · Passo 19: ordinare "per gastronomia"
-- 1. Posizione delle gastronomie (latitudine e longitudine, da Google Maps),
--    per mostrare al cliente quanto è lontana. La posizione del cliente
--    resta sul suo telefono: il calcolo si fa lì, non arriva al server.
-- 2. Gastronomia preferita del cliente, salvata nel suo profilo.

alter table public.kitchens
  add column if not exists lat double precision check (lat between -90 and 90),
  add column if not exists lng double precision check (lng between -180 and 180);

-- Le modifica solo l'admin (la regola di sicurezza sulle gastronomie resta quella di prima)
grant update (lat, lng) on public.kitchens to authenticated;

alter table public.profiles
  add column if not exists favorite_kitchen_id uuid references public.kitchens (id) on delete set null;

-- Ognuno cambia solo la propria (regola "Modifico il mio profilo")
grant update (favorite_kitchen_id) on public.profiles to authenticated;

-- Posizione indicativa per le 3 gastronomie di prova (created_at 2000-01-01), nel centro di Altamura
update public.kitchens set lat = 40.8279, lng = 16.5530
  where name = 'Bottega del Grammo (prova)' and created_at = '2000-01-01' and lat is null;
update public.kitchens set lat = 40.8238, lng = 16.5571
  where name = 'Gastronomia Murgia (prova)' and created_at = '2000-01-01' and lat is null;
update public.kitchens set lat = 40.8312, lng = 16.5468
  where name = 'Cucina di Casa (prova)' and created_at = '2000-01-01' and lat is null;
