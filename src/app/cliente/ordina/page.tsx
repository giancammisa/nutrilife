import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { RoleArea, Narrow } from "@/components/role-area";
import { requireProfile } from "@/lib/auth";
import { BASE_CATEGORIES } from "@/lib/allergens";
import { addDays, DATE_RE, formatCutoff, formatDay, isOrderOpen, romeToday } from "@/lib/dates";
import { createClient } from "@/lib/supabase/server";
import { OrderForm } from "./order-form";

export const metadata = { title: "Ordina · Nutridot" };

type Template = {
  id: string;
  name: string;
  meal_slot: "pranzo" | "cena";
  nutritionist_id: string | null;
  checked_at: string | null;
  meal_template_items: { id: string; base_id: string; grams: number; choice_group: number | null; bases: { name: string; category: string } | null }[];
};

type KitchenBase = {
  kitchen_id: string;
  base_id: string;
  allergens: string[];
  allergens_declared: boolean;
  available: boolean;
  price_per_kg_cents: number | null;
};

export default async function OrdinaPage({ searchParams }: PageProps<"/cliente/ordina">) {
  const profile = await requireProfile(["cliente"]);
  const { giorno } = await searchParams;
  const day = typeof giorno === "string" && DATE_RE.test(giorno) ? giorno : null;

  const supabase = await createClient();
  const { data: settings } = await supabase.from("app_settings").select("cutoff_hour").maybeSingle();
  const cutoffHour = settings?.cutoff_hour ?? 18;

  // Giorno non valido, troppo lontano o già chiuso: si torna alla settimana.
  if (!day || day > addDays(romeToday(), 14) || !isOrderOpen(day, cutoffHour)) redirect("/cliente");

  const [{ data: tplData }, kitchenRes, meRes, { data: dayOrders }] = await Promise.all([
    supabase
      .from("meal_templates")
      .select("id, name, meal_slot, nutritionist_id, checked_at, meal_template_items(id, base_id, grams, choice_group, bases(name, category))")
      .eq("patient_id", profile.id)
      .is("nutritionist_id", null)
      .eq("active", true)
      .order("meal_slot")
      .order("name"),
    supabase.from("kitchens").select("id, name, address, fixed_fee_cents, lat, lng").eq("active", true).order("name"),
    supabase.from("profiles").select("allergies, intolerances, favorite_kitchen_id").eq("id", profile.id).single(),
    supabase
      .from("orders")
      .select("meal_slot")
      .eq("client_id", profile.id)
      .eq("pickup_date", day)
      .neq("status", "annullato"),
  ]);

  // Se il database non ha ancora le colonne del passo 19 (posizione e preferita),
  // la pagina funziona lo stesso, senza distanza e senza preferita.
  const kitchens: { id: string; name: string; address: string | null; fixed_fee_cents: number | null; lat: number | null; lng: number | null }[] =
    kitchenRes.error
      ? ((
          await supabase.from("kitchens").select("id, name, address, fixed_fee_cents").eq("active", true).order("name")
        ).data ?? []).map((k) => ({ ...k, lat: null, lng: null }))
      : (kitchenRes.data ?? []);
  const me: { allergies: string[] | null; intolerances: string[] | null; favorite_kitchen_id: string | null } | null =
    meRes.error
      ? await supabase
          .from("profiles")
          .select("allergies, intolerances")
          .eq("id", profile.id)
          .single()
          .then(({ data }) => (data ? { ...data, favorite_kitchen_id: null } : null))
      : meRes.data;
  const templates = (tplData ?? []) as unknown as Template[];
  const kitchenIds = (kitchens ?? []).map((k) => k.id);
  const { data: kbData } = kitchenIds.length
    ? await supabase
        .from("kitchen_bases")
        .select("kitchen_id, base_id, allergens, allergens_declared, available, price_per_kg_cents")
        .in("kitchen_id", kitchenIds)
    : { data: [] };
  const kitchenBases = (kbData ?? []) as KitchenBase[];

  // Pasto libero: solo le basi che almeno un punto vendita ha davvero
  const offered = [...new Set(kitchenBases.filter((kb) => kb.available && kb.price_per_kg_cents).map((kb) => kb.base_id))];
  const { data: baseData } = offered.length
    ? await supabase.from("bases").select("id, name, category").eq("active", true).in("id", offered).order("name")
    : { data: [] };

  const allergies: string[] = me?.allergies ?? [];
  const intolerances: string[] = me?.intolerances ?? [];
  const takenSlots = new Set((dayOrders ?? []).map((o) => o.meal_slot as string));
  // Ultimo modo usato per ordinare (per piatto / per gastronomia), ricordato dal telefono
  const savedMode = (await cookies()).get("nd_ordina_modo")?.value;
  const initialMode = savedMode === "gastronomia" ? "gastronomia" : "piatto";
  const catOrder = (c: string) => BASE_CATEGORIES.findIndex((x) => x.value === c);

  return (
    <RoleArea profile={profile} title={`Ordina per ${formatDay(day)}`} back={{ href: "/cliente", label: "La mia settimana" }}>
      <Narrow>
        <p className="text-muted-foreground">
          Puoi ordinare o cambiare idea {formatCutoff(day, cutoffHour)}. Paghi al ritiro in gastronomia.
        </p>

        {(kitchens ?? []).length === 0 ? (
          <p className="rounded-lg bg-muted p-4 text-sm">
            Al momento non ci sono gastronomie disponibili.
          </p>
        ) : (
          <OrderForm
            day={day}
            templates={templates.map((t) => ({
              id: t.id,
              name: t.name,
              slot: t.meal_slot,
              verified: Boolean(t.checked_at),
              taken: takenSlots.has(t.meal_slot),
              items: [...t.meal_template_items]
                .sort(
                  (a, b) =>
                    catOrder(a.bases?.category ?? "") - catOrder(b.bases?.category ?? "") ||
                    (a.choice_group ?? 0) - (b.choice_group ?? 0),
                )
                .map((i) => ({
                  id: i.id,
                  baseId: i.base_id,
                  name: i.bases?.name ?? "",
                  grams: i.grams,
                  category: i.bases?.category ?? "altro",
                  group: i.choice_group,
                })),
            }))}
            kitchens={(kitchens ?? []).map((k) => ({
              id: k.id,
              name: k.name,
              address: k.address,
              feeCents: k.fixed_fee_cents ?? 0,
              lat: k.lat,
              lng: k.lng,
            }))}
            initialMode={initialMode}
            favoriteKitchenId={me?.favorite_kitchen_id ?? null}
            kitchenBases={kitchenBases.map((kb) => ({
              kitchenId: kb.kitchen_id,
              baseId: kb.base_id,
              allergens: kb.allergens,
              declared: kb.allergens_declared,
              available: kb.available,
              priceCents: kb.price_per_kg_cents,
            }))}
            allergies={allergies}
            intolerances={intolerances}
            bases={(baseData ?? []).map((b) => ({ id: b.id, name: b.name, category: b.category }))}
            takenSlots={[...takenSlots].filter((s): s is "pranzo" | "cena" => s === "pranzo" || s === "cena")}
          />
        )}
      </Narrow>
    </RoleArea>
  );
}
