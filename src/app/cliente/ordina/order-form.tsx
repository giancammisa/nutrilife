"use client";

import { Fragment, useActionState, useEffect, useState, useTransition } from "react";
import { placeOrder, setFavoriteKitchen } from "../actions";
import type { FormState } from "@/lib/form";
import { allergenName } from "@/lib/allergens";
import { formatEuro, mealPriceCents } from "@/lib/pricing";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { MealBlob } from "@/components/brand";
import { CheckedBadge } from "@/components/checked-badge";
import { ArrowLeftRight, Check, LocateFixed, Minus, Pencil, Plus, Star, Store, UtensilsCrossed, X } from "lucide-react";
import { BASE_CATEGORIES, categoryLabel } from "@/lib/allergens";

type Item = { id: string; baseId: string; name: string; grams: number; category: string; group: number | null };

type TemplateView = {
  id: string;
  name: string;
  slot: "pranzo" | "cena";
  verified: boolean;
  taken: boolean;
  items: Item[];
};

type KitchenView = {
  id: string;
  name: string;
  address: string | null;
  feeCents: number;
  lat: number | null;
  lng: number | null;
};
type Mode = "piatto" | "gastronomia";
type Point = { lat: number; lng: number };

// Distanza in linea d'aria (metri) tra due punti
function distanceM(a: Point, b: Point) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

// Il telefono ricorda l'ultimo modo usato (cookie tecnico, nessun dato personale)
function rememberMode(m: Mode) {
  document.cookie = `nd_ordina_modo=${m}; path=/; max-age=31536000; samesite=lax`;
}

function formatDistance(m: number) {
  if (m < 1000) return `a ${Math.max(50, Math.round(m / 50) * 50)} m`;
  return `a ${(m / 1000).toLocaleString("it-IT", { maximumFractionDigits: 1 })} km`;
}
type KitchenBaseView = {
  kitchenId: string;
  baseId: string;
  allergens: string[];
  declared: boolean;
  available: boolean;
  priceCents: number | null;
};

type Option = {
  available: boolean;
  priceCents: number | null;
  allergens: string[];
  unverified: boolean;
  conflict: string[];
  intolerance: string[];
};

// Righe del pasto: le fisse + l'alternativa scelta per ogni gruppo (la prima se non scelta).
function chosenItems(t: TemplateView, choices: Record<number, string>): Item[] {
  const firstOf = new Map<number, string>();
  for (const i of t.items) if (i.group != null && !firstOf.has(i.group)) firstOf.set(i.group, i.id);
  return t.items.filter((i) => i.group == null || i.id === (choices[i.group] ?? firstOf.get(i.group)));
}

// Stesse regole del database: disponibilita, prezzo, allergeni.
function optionFor(
  items: Item[],
  k: KitchenView,
  kbs: KitchenBaseView[],
  allergies: string[],
  intolerances: string[],
): Option {
  const lines = items.map((i) => ({ i, kb: kbs.find((x) => x.kitchenId === k.id && x.baseId === i.baseId) }));
  const available = lines.length > 0 && lines.every((l) => l.kb && l.kb.available && l.kb.priceCents);
  const allergens = [...new Set(lines.flatMap((l) => l.kb?.allergens ?? []))].sort();
  return {
    available,
    priceCents: available
      ? mealPriceCents(
          lines.map((l) => ({ grams: l.i.grams, pricePerKgCents: l.kb!.priceCents! })),
          k.feeCents,
        )
      : null,
    allergens,
    unverified: lines.some((l) => l.kb && !l.kb.declared),
    conflict: allergens.filter((a) => allergies.includes(a)),
    intolerance: allergens.filter((a) => intolerances.includes(a)),
  };
}

// Grammi possibili per un singolo ordine: dalla metà al doppio del piano (come nel database)
function gramLimits(plan: number) {
  return { min: Math.max(1, Math.ceil(plan / 2)), max: Math.min(1000, plan * 2) };
}

const FREE = "pasto-libero";

// Colori delle macro-categorie (come nella revisione del piano)
const TINT: Record<string, { dot: string; bg: string }> = {
  proteina: { dot: "bg-rose", bg: "bg-rose/20" },
  carboidrato: { dot: "bg-lemon", bg: "bg-lemon/30" },
  verdura: { dot: "bg-sage", bg: "bg-sage/25" },
  frutta: { dot: "bg-peach", bg: "bg-peach/30" },
  altro: { dot: "bg-sky", bg: "bg-sky/40" },
};

// Categoria di un gruppo di alternative: la più frequente tra le sue basi
function groupCategory(alts: Item[]): string {
  const n = new Map<string, number>();
  for (const i of alts) n.set(i.category, (n.get(i.category) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "altro";
}

type Slot = "pranzo" | "cena";
type BaseView = { id: string; name: string; category: string };

// Pasto libero: momento, basi e grammi scelti al momento; volendo si salva tra i piatti
function FreeComposer({
  bases,
  items,
  slot,
  takenSlots,
  save,
  name,
  onSlot,
  onItems,
  onSave,
  onName,
}: {
  bases: BaseView[];
  items: { baseId: string; grams: number }[];
  slot: Slot;
  takenSlots: Slot[];
  save: boolean;
  name: string;
  onSlot: (s: Slot) => void;
  onItems: (next: { baseId: string; grams: number }[]) => void;
  onSave: (v: boolean) => void;
  onName: (v: string) => void;
}) {
  const setGramsOf = (baseId: string, g: number) =>
    onItems(items.map((x) => (x.baseId === baseId ? { ...x, grams: Math.min(1000, Math.max(10, g)) } : x)));
  const free = bases.filter((b) => !items.some((x) => x.baseId === b.id));
  return (
    <div className="-mt-1 ml-4 flex flex-col gap-4 rounded-[22px] border-l-4 border-ink bg-white/80 p-4">
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-bold uppercase tracking-wide">Per quando</h3>
        <div role="radiogroup" aria-label="Pranzo o cena" className="flex gap-2">
          {(["pranzo", "cena"] as const).map((s) => {
            const taken = takenSlots.includes(s);
            return (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={slot === s}
                disabled={taken}
                onClick={() => onSlot(s)}
                className={cn(
                  "inline-flex min-h-11 flex-1 flex-col items-center justify-center rounded-full border px-4 text-sm font-semibold transition-colors disabled:opacity-40",
                  slot === s ? "border-ink bg-ink text-paper" : "border-ink/15 bg-white hover:bg-paper",
                )}
              >
                {SLOT_LABEL[s]}
                {taken && <span className="text-[11px] font-normal">già ordinato</span>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-2 border-t border-ink/10 pt-3">
        <h3 className="text-sm font-bold uppercase tracking-wide">Cosa c&apos;è nel piatto</h3>
        {items.length === 0 && (
          <p className="text-xs text-muted-foreground">Aggiungi una base alla volta e scegli i grammi.</p>
        )}
        <ul className="flex flex-col gap-2">
          {items.map((x) => {
            const b = bases.find((y) => y.id === x.baseId);
            if (!b) return null;
            return (
              <li key={x.baseId} className="flex items-center gap-2 rounded-2xl bg-paper/70 px-3 py-2">
                <span className="flex w-0 min-w-0 flex-1 flex-col">
                  <span className="break-words text-sm font-semibold">{b.name}</span>
                  <span className="text-xs text-muted-foreground">{categoryLabel(b.category)}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label={`Meno ${b.name}`}
                    disabled={x.grams <= 10}
                    onClick={() => setGramsOf(x.baseId, x.grams - 10)}
                    className="inline-flex size-9 items-center justify-center rounded-full border border-ink/15 bg-white disabled:opacity-30"
                  >
                    <Minus className="size-4" aria-hidden />
                  </button>
                  <span className="num w-14 text-center text-sm font-semibold" aria-live="polite">
                    {x.grams} g
                  </span>
                  <button
                    type="button"
                    aria-label={`Più ${b.name}`}
                    disabled={x.grams >= 1000}
                    onClick={() => setGramsOf(x.baseId, x.grams + 10)}
                    className="inline-flex size-9 items-center justify-center rounded-full border border-ink/15 bg-white disabled:opacity-30"
                  >
                    <Plus className="size-4" aria-hidden />
                  </button>
                  <button
                    type="button"
                    aria-label={`Togli ${b.name}`}
                    onClick={() => onItems(items.filter((y) => y.baseId !== x.baseId))}
                    className="ml-1 inline-flex size-8 items-center justify-center rounded-full text-ink/60 hover:bg-ink/5"
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
        {items.length < 12 && free.length > 0 && (
          <label className="flex items-center gap-2 rounded-2xl border border-dashed border-ink/25 px-3 py-2">
            <Plus className="size-4 shrink-0" aria-hidden />
            <span className="sr-only">Aggiungi una base</span>
            <select
              value=""
              onChange={(e) => {
                if (e.target.value) onItems([...items, { baseId: e.target.value, grams: 100 }]);
              }}
              className="w-0 min-w-0 flex-1 bg-transparent py-1.5 text-sm font-semibold outline-none"
            >
              <option value="">Aggiungi una base…</option>
              {BASE_CATEGORIES.map((c) => {
                const list = free.filter((b) => b.category === c.value);
                return list.length > 0 ? (
                  <optgroup key={c.value} label={categoryLabel(c.value)}>
                    {list.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </optgroup>
                ) : null;
              })}
            </select>
          </label>
        )}
      </div>

      <div className="flex flex-col gap-2 border-t border-ink/10 pt-3">
        <label className="flex items-center gap-3 text-sm font-semibold">
          <Checkbox checked={save} onCheckedChange={(v) => onSave(v === true)} />
          Salvalo anche tra i miei piatti
        </label>
        {save && (
          <input
            value={name}
            onChange={(e) => onName(e.target.value)}
            maxLength={60}
            placeholder="Nome del piatto, es. Pranzo veloce"
            aria-label="Nome del piatto"
            className="h-11 rounded-2xl border border-ink/15 bg-white px-3 text-sm outline-none focus-visible:border-ink"
          />
        )}
        <p className="text-xs text-muted-foreground">
          {save
            ? "Lo ritrovi in I miei piatti per le prossime volte."
            : "Vale solo per questo ordine: non finisce tra i tuoi piatti."}
        </p>
      </div>
    </div>
  );
}

const SLOT_LABEL = { pranzo: "Pranzo", cena: "Cena" } as const;

function Choice({
  selected,
  disabled,
  onSelect,
  children,
}: {
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "flex w-full flex-col gap-1 rounded-[24px] border p-4 text-left transition-colors disabled:opacity-50",
        selected
          ? "border-transparent bg-lemon text-ink [&_.text-muted-foreground]:text-ink/70"
          : "bg-card hover:border-ink/25",
      )}
    >
      {children}
    </button>
  );
}

export function OrderForm({
  day,
  templates,
  kitchens,
  kitchenBases,
  allergies,
  intolerances,
  bases,
  takenSlots,
  initialMode,
  favoriteKitchenId,
}: {
  day: string;
  templates: TemplateView[];
  kitchens: KitchenView[];
  kitchenBases: KitchenBaseView[];
  allergies: string[];
  intolerances: string[];
  /** Basi che almeno un punto vendita ha: per il pasto libero */
  bases: BaseView[];
  /** Momenti (pranzo/cena) già ordinati in questo giorno */
  takenSlots: Slot[];
  /** Ultimo modo usato: scegliere prima il piatto o prima la gastronomia */
  initialMode: Mode;
  favoriteKitchenId: string | null;
}) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [favorite, setFavorite] = useState<string | null>(
    kitchens.some((k) => k.id === favoriteKitchenId) ? favoriteKitchenId : null,
  );
  // Per gastronomia: dove ritira (si parte dalla preferita, se c'è)
  const [shop, setShop] = useState<string | null>(favorite ?? (kitchens.length === 1 ? kitchens[0].id : null));
  // Posizione del cliente: resta solo nel telefono, serve a calcolare la distanza
  const [here, setHere] = useState<Point | null>(null);
  const [locating, setLocating] = useState<"idle" | "wait" | "no">("idle");
  const [, startFav] = useTransition();
  const shopMode = mode === "gastronomia";
  const hasCoords = kitchens.some((k) => k.lat != null && k.lng != null);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [kitchenId, setKitchenId] = useState<string | null>(
    kitchens.length === 1 ? kitchens[0].id : null,
  );
  const [ack, setAck] = useState(false);
  const [choices, setChoices] = useState<Record<number, string>>({});
  // Grammi cambiati solo per questo ordine (id riga -> grammi); il piatto salvato non cambia
  const [grams, setGrams] = useState<Record<string, number>>({});
  const [editGrams, setEditGrams] = useState(false);
  // Pasto libero: fuori dai piatti salvati, basi e grammi scelti adesso
  const [freeSlot, setFreeSlot] = useState<Slot>(takenSlots.includes("pranzo") ? "cena" : "pranzo");
  const [freeItems, setFreeItems] = useState<{ baseId: string; grams: number }[]>([]);
  const [saveFree, setSaveFree] = useState(false);
  const [freeName, setFreeName] = useState("");
  // "Dividi": ogni parte del pasto puo' venire da un punto vendita diverso
  const [split, setSplit] = useState(false);
  const [assign, setAssign] = useState<Record<string, string>>({});
  const [state, action, pending] = useActionState<FormState, FormData>(placeOrder, { error: null, ok: null });

  const locate = () => {
    if (!("geolocation" in navigator)) return setLocating("no");
    setLocating("wait");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setHere({ lat: p.coords.latitude, lng: p.coords.longitude });
        setLocating("idle");
      },
      () => setLocating("no"),
      { maximumAge: 600000, timeout: 10000 },
    );
  };
  // Se il permesso è già stato dato, la distanza compare da sola
  useEffect(() => {
    if (!hasCoords || !navigator.permissions) return;
    navigator.permissions
      .query({ name: "geolocation" })
      .then((r) => {
        if (r.state === "granted") locate();
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const has = (kid: string, baseId: string) =>
    kitchenBases.some((kb) => kb.kitchenId === kid && kb.baseId === baseId && kb.available && kb.priceCents);
  const distanceOf = (k: KitchenView) =>
    here && k.lat != null && k.lng != null ? distanceM(here, { lat: k.lat, lng: k.lng }) : null;
  // Per gastronomia: per ogni gruppo si propone la prima alternativa che quel punto ha
  const effChoices = (t: TemplateView, base: Record<number, string>): Record<number, string> => {
    if (!shopMode || !shop) return base;
    const out: Record<number, string> = { ...base };
    for (const i of t.items) {
      const g = i.group;
      if (g == null) continue;
      const cur = out[g] ? t.items.find((x) => x.id === out[g]) : null;
      if (cur && has(shop, cur.baseId)) continue;
      const alt = t.items.find((x) => x.group === g && has(shop, x.baseId));
      if (alt) out[g] = alt.id;
    }
    return out;
  };
  // Cosa manca a un pasto in un punto vendita (per un gruppo basta un'alternativa)
  const missingAt = (t: TemplateView, kid: string): string[] => {
    const out: string[] = [];
    const seen = new Set<number>();
    for (const i of t.items) {
      if (i.group == null) {
        if (!has(kid, i.baseId)) out.push(i.name);
      } else if (!seen.has(i.group)) {
        seen.add(i.group);
        const alts = t.items.filter((x) => x.group === i.group);
        if (!alts.some((a) => has(kid, a.baseId))) out.push(alts.map((a) => a.name).join(" o "));
      }
    }
    return out;
  };
  const shopKitchen = shopMode ? (kitchens.find((k) => k.id === shop) ?? null) : null;
  const toggleFavorite = (kid: string) => {
    const before = favorite;
    const next = favorite === kid ? null : kid;
    setFavorite(next);
    startFav(async () => {
      const res = await setFavoriteKitchen(next);
      if (!res.ok) setFavorite(before);
    });
  };
  const chooseMode = (m: Mode) => {
    if (m === mode) return;
    rememberMode(m);
    setMode(m);
    setTemplateId(null);
    setChoices({});
    setSplit(false);
    setAck(false);
  };
  // Elenco dei punti vendita "per gastronomia": preferita, poi la più vicina, poi per nome
  const shopList = kitchens
    .map((k) => ({
      k,
      d: distanceOf(k),
      meals: templates.filter((t) => !t.taken && missingAt(t, k.id).length === 0).length,
    }))
    .sort(
      (a, b) =>
        Number(b.k.id === favorite) - Number(a.k.id === favorite) ||
        (a.d ?? Infinity) - (b.d ?? Infinity) ||
        a.k.name.localeCompare(b.k.name, "it"),
    );
  const freeBases = shopMode && shop ? bases.filter((b) => has(shop, b.id)) : bases;

  const freeTemplate: TemplateView = {
    id: FREE,
    name: "Pasto libero",
    slot: freeSlot,
    verified: false,
    taken: takenSlots.includes(freeSlot),
    items: freeItems.flatMap((f) => {
      const b = bases.find((x) => x.id === f.baseId);
      return b ? [{ id: b.id, baseId: b.id, name: b.name, grams: f.grams, category: b.category, group: null }] : [];
    }),
  };
  const isFree = templateId === FREE;
  const template = isFree ? freeTemplate : (templates.find((t) => t.id === templateId) ?? null);
  const planItems = template ? chosenItems(template, effChoices(template, choices)) : [];
  const items = planItems.map((i) => (grams[i.id] != null ? { ...i, grams: grams[i.id] } : i));
  const changedGrams = Object.fromEntries(
    planItems.filter((i) => grams[i.id] != null && grams[i.id] !== i.grams).map((i) => [i.id, grams[i.id]]),
  );
  const gramsChanged = Object.keys(changedGrams).length > 0;
  const setItemGrams = (id: string, plan: number, value: number) => {
    const { min, max } = gramLimits(plan);
    setGrams((g) => ({ ...g, [id]: Math.min(max, Math.max(min, value)) }));
  };
  const optionAt = (k: KitchenView) => optionFor(items, k, kitchenBases, allergies, intolerances);
  const canSupply = (i: Item, k: KitchenView) => has(k.id, i.baseId);
  // Chi prepara ogni riga: il punto vendita unico, oppure quello scelto riga per riga
  // Punti vendita dal più conveniente; se quello scelto non ha tutto, si propone il più conveniente
  const ranked = kitchens
    .map((k) => ({ k, o: optionAt(k) }))
    .sort((a, b) =>
      a.o.available === b.o.available
        ? (a.o.priceCents ?? 0) - (b.o.priceCents ?? 0)
        : a.o.available
          ? -1
          : 1,
    );
  const offering = ranked.filter((r) => r.o.available);
  const cheapestId = offering[0]?.k.id ?? null;
  const chosenKitchen = shopMode
    ? shop
    : kitchenId && offering.some((r) => r.k.id === kitchenId)
      ? kitchenId
      : cheapestId;
  const supplier = (i: Item): string | null => (split && !shopMode ? (assign[i.id] ?? null) : chosenKitchen);
  const parts = kitchens
    .map((k) => ({ k, items: items.filter((i) => supplier(i) === k.id) }))
    .filter((p) => p.items.length > 0)
    .map((p) => ({ ...p, option: optionFor(p.items, p.k, kitchenBases, allergies, intolerances) }));
  const allAssigned = items.length > 0 && items.every((i) => supplier(i) != null);
  const available = allAssigned && parts.every((p) => p.option.available);
  const totalCents = available ? parts.reduce((sum, p) => sum + (p.option.priceCents ?? 0), 0) : null;
  const summary = {
    allergens: [...new Set(parts.flatMap((p) => p.option.allergens))].sort(),
    conflict: [...new Set(parts.flatMap((p) => p.option.conflict))],
    intolerance: [...new Set(parts.flatMap((p) => p.option.intolerance))],
    unverified: parts.some((p) => p.option.unverified),
  };
  // Gruppi di alternative del pasto scelto (solo quelli con almeno due basi)
  const groups = template
    ? [...new Set(template.items.filter((i) => i.group != null).map((i) => i.group as number))]
        .map((g) => template.items.filter((i) => i.group === g))
        .filter((alts) => alts.length > 1)
    : [];
  const blocked = summary.conflict.length > 0;
  const canSubmit = available && !blocked && (!summary.unverified || ack) && !template?.taken;

  return (
    <form action={action} className="flex flex-col gap-6">
      <input type="hidden" name="day" value={day} />
      <input type="hidden" name="template_id" value={templateId ?? ""} />
      <input type="hidden" name="grams" value={JSON.stringify(changedGrams)} />
      {isFree && (
        <>
          <input type="hidden" name="free_slot" value={freeSlot} />
          <input type="hidden" name="free_name" value={saveFree ? freeName : ""} />
          <input
            type="hidden"
            name="free_items"
            value={JSON.stringify(
              parts.flatMap((p) => p.items.map((i) => ({ base_id: i.baseId, grams: i.grams, kitchen_id: p.k.id }))),
            )}
          />
        </>
      )}
      <input
        type="hidden"
        name="parts"
        value={JSON.stringify(parts.map((p) => ({ kitchen_id: p.k.id, items: p.items.map((i) => i.id) })))}
      />

      <div className="flex flex-col gap-2">
        <div
          role="radiogroup"
          aria-label="Come vuoi ordinare"
          className="grid grid-cols-2 gap-1 rounded-full border border-ink/15 bg-white/70 p-1"
        >
          {(
            [
              ["piatto", "Per piatto", UtensilsCrossed],
              ["gastronomia", "Per gastronomia", Store],
            ] as const
          ).map(([m, label, Icon]) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              onClick={() => chooseMode(m)}
              className={cn(
                "inline-flex h-11 items-center justify-center gap-2 rounded-full text-sm font-semibold transition-colors",
                mode === m ? "bg-ink text-paper" : "text-ink/70 hover:bg-white",
              )}
            >
              <Icon className="size-4" aria-hidden />
              {label}
            </button>
          ))}
        </div>
        <p className="px-1 text-xs text-muted-foreground">
          {shopMode
            ? "Prima scegli dove ritirare, poi il pasto con quello che hanno lì."
            : "Prima scegli il pasto, poi dove ritirarlo al prezzo migliore."}
        </p>
      </div>

      {shopMode && (
        <section className="flex flex-col gap-2" role="radiogroup" aria-label="Gastronomia">
          {shopKitchen ? (
            <div className="flex items-center justify-between gap-3">
              <h2 className="section-title">Ritiri da</h2>
              {kitchens.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setShop(null);
                    setTemplateId(null);
                    setChoices({});
                    setFreeItems([]);
                    setAck(false);
                  }}
                  className="inline-flex h-10 shrink-0 items-center gap-2 rounded-full border border-ink/15 bg-white/70 px-4 text-sm font-semibold transition-colors hover:bg-white"
                >
                  <ArrowLeftRight className="size-4" aria-hidden />
                  Cambia
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              <h2 className="section-title">Dove ritiri</h2>
              {hasCoords && !here && (
                <div className="flex flex-col items-start gap-1">
                  <button
                    type="button"
                    onClick={locate}
                    disabled={locating === "wait"}
                    className="inline-flex h-10 items-center gap-2 rounded-full border border-ink/15 bg-white/70 px-4 text-sm font-semibold transition-colors hover:bg-white disabled:opacity-50"
                  >
                    <LocateFixed className="size-4" aria-hidden />
                    {locating === "wait" ? "Cerco…" : "Usa la mia posizione"}
                  </button>
                  <p className="text-xs text-muted-foreground">
                    {locating === "no"
                      ? "Posizione non disponibile: le trovi in ordine di nome."
                      : "Serve solo a mostrarti la distanza: la posizione resta sul telefono."}
                  </p>
                </div>
              )}
            </div>
          )}
          {shopList.map(({ k, d, meals }) =>
            shop && shop !== k.id ? null : (
              <div key={k.id} className="relative">
                <Choice
                  selected={shop === k.id}
                  onSelect={() => {
                    setShop(k.id);
                    setTemplateId(null);
                    setChoices({});
                    setFreeItems((f) => f.filter((x) => has(k.id, x.baseId)));
                    setAck(false);
                  }}
                >
                  <span className="flex flex-col pr-12">
                    {k.id === favorite && (
                      <span className="mb-1 inline-flex w-fit items-center rounded-full bg-rose px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-ink">
                        La tua preferita
                      </span>
                    )}
                    <span className="text-base font-semibold">{k.name}</span>
                    {k.address && <span className="text-sm text-muted-foreground">{k.address}</span>}
                  </span>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    {d != null && <span className="font-semibold">{formatDistance(d)}</span>}
                    {templates.length > 0 && (
                      <span className="text-muted-foreground">
                        {meals === 0
                          ? "Nessuno dei tuoi piatti completo"
                          : `${meals} ${meals === 1 ? "piatto" : "piatti"} su ${templates.filter((t) => !t.taken).length} completi`}
                      </span>
                    )}
                  </span>
                </Choice>
                <button
                  type="button"
                  aria-pressed={favorite === k.id}
                  aria-label={favorite === k.id ? `Togli ${k.name} dalle preferite` : `Segna ${k.name} come preferita`}
                  onClick={() => toggleFavorite(k.id)}
                  className="absolute right-2 top-2 inline-flex size-11 items-center justify-center rounded-full hover:bg-ink/5"
                >
                  <Star className={cn("size-5", favorite === k.id ? "fill-ink text-ink" : "text-ink/40")} aria-hidden />
                </button>
              </div>
            ),
          )}
        </section>
      )}

      {(!shopMode || shop) && (
      <section className="flex flex-col gap-2" role="radiogroup" aria-label="Pasto tipo">
        <div className="flex flex-col gap-1">
          {template ? (
            <div className="flex items-center justify-between gap-3">
              <h2 className="section-title">Il tuo pasto</h2>
              <button
                type="button"
                onClick={() => {
                  setTemplateId(null);
                  setAck(false);
                }}
                className="inline-flex h-10 shrink-0 items-center gap-2 rounded-full border border-ink/15 bg-white/70 px-4 text-sm font-semibold transition-colors hover:bg-white"
              >
                <ArrowLeftRight className="size-4" aria-hidden />
                Cambia pasto
              </button>
            </div>
          ) : (
            <>
              <h2 className="section-title">Quale pasto</h2>
              <p className="text-sm text-muted-foreground">
                Sono proposte dai tuoi piatti: tocca quello che vuoi. Niente è ordinato finché non premi Conferma
                ordine.
              </p>
            </>
          )}
        </div>
        {templates.map((t) => {
          if (templateId && templateId !== t.id) return null;
          const missing = shopKitchen ? missingAt(t, shopKitchen.id) : [];
          const preview = t.id === templateId ? items : chosenItems(t, effChoices(t, {}));
          const priceHere =
            shopKitchen && missing.length === 0
              ? optionFor(preview, shopKitchen, kitchenBases, allergies, intolerances).priceCents
              : null;
          return (
          <Fragment key={t.id}>
            <Choice
              selected={templateId === t.id}
              disabled={t.taken || missing.length > 0}
              onSelect={() => {
                if (t.id !== templateId) {
                  setGrams({});
                  setEditGrams(false);
                }
                setTemplateId(t.id);
                setChoices({});
                setAck(false);
              }}
            >
              <span className="flex items-center justify-between gap-3">
                <span className="flex flex-col">
                  {!t.taken && missing.length === 0 && (
                    <span
                      className={cn(
                        "mb-1 inline-flex w-fit items-center rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide",
                        t.id === templateId ? "bg-ink text-lemon" : "border border-dashed border-ink/30 text-ink/60",
                      )}
                    >
                      {t.id === templateId ? "Scelto" : "Proposta · tocca per scegliere"}
                    </span>
                  )}
                  <span className="text-base font-semibold">{t.name}</span>
                  <span className="text-xs font-semibold uppercase text-muted-foreground">
                    {SLOT_LABEL[t.slot]}
                    {priceHere != null && ` · ${formatEuro(priceHere)} qui`}
                  </span>
                  {t.verified && <CheckedBadge className="mt-1" />}
                </span>
                <MealBlob items={preview} size={40} />
              </span>
              <span className="text-sm text-muted-foreground">
                {t.taken
                  ? `Hai già ordinato il ${SLOT_LABEL[t.slot].toLowerCase()} di questo giorno`
                  : missing.length > 0
                    ? `Qui manca: ${missing.join(", ")}`
                    : preview.map((i) => `${i.name} ${i.grams} g`).join(" · ")}
              </span>
            </Choice>
            {t.id === templateId && !t.taken && (
              <div className="-mt-1 ml-4 flex flex-col gap-4 rounded-[22px] border-l-4 border-ink bg-white/80 p-4">
                {groups.length > 0 && (
                  <div className="flex flex-col gap-0.5">
                    <h3 className="text-sm font-bold uppercase tracking-wide">Scegli tu</h3>
                    <p className="text-xs text-muted-foreground">Per questo pasto puoi scegliere tra queste basi.</p>
                  </div>
                )}
                {groups.map((alts) => {
                  const g = alts[0].group as number;
                  const current = effChoices(t, choices)[g] ?? alts[0].id;
                  const cat = groupCategory(alts);
                  const tint = TINT[cat] ?? TINT.altro;
                  return (
                    <div key={g} className={cn("flex flex-col gap-2 rounded-2xl p-3", tint.bg)}>
                      <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide">
                        <span className={cn("size-3 rounded-full border border-ink", tint.dot)} aria-hidden />
                        {categoryLabel(cat)}
                        <span className="font-normal normal-case tracking-normal text-muted-foreground">
                          · scegline una
                        </span>
                      </p>
                      <div role="radiogroup" aria-label={`Scelta: ${categoryLabel(cat)}`} className="flex flex-wrap gap-2">
                        {alts.map((i) => {
                          const on = current === i.id;
                          const elsewhere =
                            shopKitchen && !has(shopKitchen.id, i.baseId)
                              ? kitchens.filter((k) => has(k.id, i.baseId)).map((k) => k.name)
                              : null;
                          return (
                            <button
                              key={i.id}
                              type="button"
                              role="radio"
                              aria-checked={on}
                              disabled={elsewhere != null}
                              onClick={() => {
                                setChoices((c) => ({ ...c, [g]: i.id }));
                                setAck(false);
                              }}
                              className={cn(
                                "inline-flex min-h-11 items-center gap-2 rounded-full border-2 px-4 text-sm font-semibold transition-colors",
                                on ? cn("border-ink text-ink", tint.dot) : "border-transparent bg-white/85 hover:bg-white",
                                elsewhere && "flex-col items-start justify-center gap-0 border-dashed text-left border-ink/20 bg-white/40 py-1.5 text-ink/45 hover:bg-white/40",
                              )}
                            >
                              <span className="inline-flex items-center gap-2">
                                {on && <Check className="size-4" aria-hidden />}
                                {i.name}
                                <span className={cn("num text-xs", on ? "text-ink/70" : "text-muted-foreground")}>
                                  {i.grams} g
                                </span>
                              </span>
                              {elsewhere && (
                                <span className="text-[11px] font-normal">
                                  {elsewhere.length === 0
                                    ? "non disponibile"
                                    : elsewhere.length <= 2
                                      ? `solo in ${elsewhere.join(" e ")}`
                                      : `solo in ${elsewhere[0]} e altri ${elsewhere.length - 1}`}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                <div className={cn("flex flex-col gap-3", groups.length > 0 && "border-t border-ink/10 pt-3")}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <h3 className="text-sm font-bold uppercase tracking-wide">Grammi</h3>
                      <p className="text-xs text-muted-foreground">
                        {gramsChanged ? "Cambiati solo per questo ordine" : "Come nel piano"}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-expanded={editGrams}
                      onClick={() => setEditGrams(!editGrams)}
                      className={cn(
                        "inline-flex h-10 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors",
                        editGrams ? "border-ink bg-ink text-paper" : "border-ink/15 bg-white hover:bg-paper",
                      )}
                    >
                      {editGrams ? <Check className="size-4" aria-hidden /> : <Pencil className="size-4" aria-hidden />}
                      {editGrams ? "Fatto" : "Cambia"}
                    </button>
                  </div>

                  {editGrams && (
                    <>
                      <ul className="flex flex-col gap-2">
                        {items.map((i) => {
                          const plan = planItems.find((x) => x.id === i.id)?.grams ?? i.grams;
                          const { min, max } = gramLimits(plan);
                          const changed = i.grams !== plan;
                          return (
                            <li
                              key={i.id}
                              className={cn(
                                "flex items-center gap-3 rounded-2xl px-3 py-2",
                                changed ? "bg-lemon/60" : "bg-paper/70",
                              )}
                            >
                              <span className="flex w-0 min-w-0 flex-1 flex-col">
                                <span className="break-words text-sm font-semibold">{i.name}</span>
                                <span className="text-xs text-muted-foreground">
                                  {changed ? `nel piano ${plan} g` : "come nel piano"}
                                </span>
                              </span>
                              <span className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  aria-label={`Meno ${i.name}`}
                                  disabled={i.grams <= min}
                                  onClick={() => {
                                    setItemGrams(i.id, plan, i.grams - 10);
                                    setAck(false);
                                  }}
                                  className="inline-flex size-10 items-center justify-center rounded-full border border-ink/15 bg-white disabled:opacity-30"
                                >
                                  <Minus className="size-4" aria-hidden />
                                </button>
                                <span className="num w-14 text-center text-base font-semibold" aria-live="polite">
                                  {i.grams} g
                                </span>
                                <button
                                  type="button"
                                  aria-label={`Più ${i.name}`}
                                  disabled={i.grams >= max}
                                  onClick={() => {
                                    setItemGrams(i.id, plan, i.grams + 10);
                                    setAck(false);
                                  }}
                                  className="inline-flex size-10 items-center justify-center rounded-full border border-ink/15 bg-white disabled:opacity-30"
                                >
                                  <Plus className="size-4" aria-hidden />
                                </button>
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                      <p className="text-xs text-muted-foreground">
                        Valgono solo per questo ordine: il piatto salvato non cambia. Puoi scegliere tra la metà e il
                        doppio dei grammi del piano.
                      </p>
                      {gramsChanged && t.verified && (
                        <p className="rounded-2xl bg-peach/50 px-3 py-2 text-xs">
                          Con grammi diversi dal piano, questo ordine non avrà il bollino «Verificato dal
                          nutrizionista».
                        </p>
                      )}
                      {gramsChanged && (
                        <button
                          type="button"
                          onClick={() => {
                            setGrams({});
                            setAck(false);
                          }}
                          className="self-start text-sm font-semibold underline underline-offset-4"
                        >
                          Torna ai grammi del piano
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}
          </Fragment>
          );
        })}

        {(!templateId || isFree) && (
        <Choice
          selected={isFree}
          onSelect={() => {
            if (!isFree) {
              setGrams({});
              setEditGrams(false);
            }
            setTemplateId(FREE);
            setChoices({});
            setAck(false);
          }}
        >
          <span className="flex items-center justify-between gap-3">
            <span className="flex flex-col">
              <span
                className={cn(
                  "mb-1 inline-flex w-fit items-center rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide",
                  isFree ? "bg-ink text-lemon" : "border border-dashed border-ink/30 text-ink/60",
                )}
              >
                {isFree ? "Scelto" : "Fuori piano · tocca per comporre"}
              </span>
              <span className="text-base font-semibold">Pasto libero</span>
            </span>
            {isFree && items.length > 0 ? (
              <MealBlob items={items} size={40} />
            ) : (
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-dashed border-ink/30">
                <Plus className="size-4" aria-hidden />
              </span>
            )}
          </span>
          <span className="text-sm text-muted-foreground">
            {isFree && items.length > 0
              ? items.map((i) => `${i.name} ${i.grams} g`).join(" · ")
              : "Scegli tu le basi e i grammi, solo per questa volta."}
          </span>
        </Choice>
        )}
        {isFree && (
          <FreeComposer
            bases={freeBases}
            items={freeItems}
            slot={freeSlot}
            takenSlots={takenSlots}
            save={saveFree}
            name={freeName}
            onSlot={(s) => {
              setFreeSlot(s);
              setAck(false);
            }}
            onItems={(next) => {
              setFreeItems(next);
              setAck(false);
            }}
            onSave={setSaveFree}
            onName={setFreeName}
          />
        )}
      </section>
      )}

      {!shopMode && template && items.length > 0 && (
      <section className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <h2 className="section-title">Dove lo ritiri</h2>
          {kitchens.length > 1 && template && (
            <button
              type="button"
              aria-pressed={split}
              onClick={() => {
                setAck(false);
                if (!split) {
                  // si parte dal punto vendita gia' scelto, dove puo' fornire la base
                  const first: Record<string, string> = {};
                  for (const i of items) {
                    const cur = kitchens.find((k) => k.id === chosenKitchen);
                    const k = cur && canSupply(i, cur) ? cur : kitchens.find((x) => canSupply(i, x));
                    if (k) first[i.id] = k.id;
                  }
                  setAssign(first);
                }
                setSplit(!split);
              }}
              className={cn(
                "inline-flex h-10 shrink-0 items-center rounded-full border px-4 text-sm font-semibold transition-colors",
                split ? "border-ink bg-ink text-paper" : "border-ink/15 bg-white/70 hover:bg-white",
              )}
            >
              {split ? "Un solo punto" : "Dividi tra più punti"}
            </button>
          )}
        </div>

        {!split && (
          <div className="flex flex-col gap-2" role="radiogroup" aria-label="Punto di ritiro">
            {offering.map(({ k, o }) => (
              <Choice
                key={k.id}
                selected={chosenKitchen === k.id}
                onSelect={() => {
                  setKitchenId(k.id);
                  setAck(false);
                }}
              >
                <span className="flex items-baseline justify-between gap-3">
                  <span className="font-medium">{k.name}</span>
                  <span className="text-base font-semibold">
                    {o.priceCents != null ? formatEuro(o.priceCents) : ""}
                  </span>
                </span>
                {(k.address || (k.id === cheapestId && offering.length > 1)) && (
                  <span className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
                    <span>{k.address}</span>
                    {k.id === cheapestId && offering.length > 1 && (
                      <span className="rounded-full bg-sage px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-ink">
                        Il più conveniente
                      </span>
                    )}
                  </span>
                )}
              </Choice>
            ))}
            {offering.length > 0 && offering.length < kitchens.length && (
              <p className="px-1 text-xs text-muted-foreground">
                Non hanno tutto il pasto: {ranked.filter((r) => !r.o.available).map((r) => r.k.name).join(", ")}.
              </p>
            )}
            {kitchens.length > 1 && template && !kitchens.some((k) => optionAt(k).available) && (
              <p className="rounded-[20px] bg-warning/10 p-3 text-sm">
                Nessun punto vendita ha tutto il pasto: usa &quot;Dividi tra più punti&quot; e scegli dove prendere
                ogni parte.
              </p>
            )}
          </div>
        )}

        {split && (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted-foreground">
              Scegli dove prendere ogni parte. Ritirerai in più punti, ognuno con il suo biglietto e il suo costo
              fisso.
            </p>
            {items.map((i) => {
              const sellers = kitchens.filter((k) => canSupply(i, k));
              return (
                <div key={i.id} role="radiogroup" aria-label={`Dove prendere ${i.name}`} className="flex flex-col gap-2">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="card-title">{i.name}</span>
                    <span className="num text-sm text-muted-foreground">{i.grams} g</span>
                  </span>
                  {sellers.length === 0 ? (
                    <p className="text-sm text-destructive">Nessun punto vendita ha questa base.</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {sellers.map((k) => {
                        const kb = kitchenBases.find((x) => x.kitchenId === k.id && x.baseId === i.baseId);
                        const on = assign[i.id] === k.id;
                        return (
                          <button
                            key={k.id}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            onClick={() => {
                              setAssign((a) => ({ ...a, [i.id]: k.id }));
                              setAck(false);
                            }}
                            className={cn(
                              "inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors",
                              on ? "border-ink bg-ink text-paper" : "border-ink/15 bg-white/70 hover:bg-white",
                            )}
                          >
                            {k.name}
                            <span className={cn("num text-xs", on ? "text-lemon" : "text-muted-foreground")}>
                              {formatEuro(Math.round((i.grams * (kb?.priceCents ?? 0)) / 1000))}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
      )}

      {parts.length > 1 && (
        <section className="flex flex-col gap-3 rounded-[28px] border bg-card p-5" aria-live="polite">
          <h2 className="section-title">Ritiri in {parts.length} punti</h2>
          {parts.map((p) => (
            <div key={p.k.id} className="flex flex-col gap-1 border-t pt-3 first:border-t-0 first:pt-0">
              <span className="flex items-baseline justify-between gap-3">
                <span className="card-title">{p.k.name}</span>
                <span className="num text-base">{p.option.available ? formatEuro(p.option.priceCents ?? 0) : "—"}</span>
              </span>
              {p.k.address && <span className="text-xs text-muted-foreground">{p.k.address}</span>}
              <span className="text-sm">{p.items.map((i) => `${i.name} ${i.grams} g`).join(" · ")}</span>
              <span className="text-xs text-muted-foreground">
                Costo fisso {formatEuro(p.k.feeCents)} incluso in questo punto
              </span>
            </div>
          ))}
        </section>
      )}

      {available && (
        <section className="flex flex-col gap-3 rounded-lg border bg-card p-4" aria-live="polite">
          <h2 className="section-title">Allergeni</h2>

          {summary.allergens.length === 0 && !summary.unverified && (
            <p className="text-sm text-primary">Nessun allergene dichiarato in questo pasto.</p>
          )}
          {summary.allergens.length > 0 && (
            <p className="text-sm">
              Contiene: <strong>{summary.allergens.map(allergenName).join(", ")}</strong>
            </p>
          )}

          {blocked && (
            <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
              <strong>Ordine bloccato.</strong> Contiene {summary.conflict.map(allergenName).join(", ")}, che
              hai indicato tra le tue allergie.
            </p>
          )}

          {!blocked && summary.intolerance.length > 0 && (
            <p className="rounded-lg bg-accent/30 p-3 text-sm">
              Attenzione: contiene {summary.intolerance.map(allergenName).join(", ")}, che hai indicato tra
              le intolleranze.
            </p>
          )}

          {!blocked && summary.unverified && (
            <div className="flex flex-col gap-3 rounded-lg bg-warning/15 p-3 text-sm">
              <p>
                <strong>Allergeni non verificati:</strong> la gastronomia non ha ancora confermato gli
                allergeni di alcune basi di questo pasto.
              </p>
              <div className="flex items-start gap-3">
                <Checkbox
                  id="ack_unverified"
                  name="ack_unverified"
                  checked={ack}
                  onCheckedChange={(v) => setAck(v === true)}
                  className="mt-0.5"
                />
                <Label htmlFor="ack_unverified" className="font-normal leading-relaxed">
                  Confermo che verificherò gli allergeni con la gastronomia
                </Label>
              </div>
            </div>
          )}
        </section>
      )}

      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}

      <div className="sticky bottom-3 flex flex-col gap-3 rounded-[28px] border border-white/10 bg-ink/90 p-4 text-paper backdrop-blur-xl text-paper pb-[max(1rem,env(safe-area-inset-bottom))]">
        {totalCents != null && (
          <p className="flex items-baseline justify-between">
            <span className="text-sm text-paper/70">
              {parts.length > 1 ? `Totale in ${parts.length} punti, paghi al ritiro` : "Totale, paghi al ritiro"}
            </span>
            <span className="display text-4xl text-lemon">{formatEuro(totalCents)}</span>
          </p>
        )}
        <Button type="submit" size="lg" variant="lemon" className="h-12 rounded-full text-base" disabled={!canSubmit || pending}>
          {pending ? "Invio…" : template ? "Conferma ordine" : "Scegli prima un pasto"}
        </Button>
      </div>
    </form>
  );
}
