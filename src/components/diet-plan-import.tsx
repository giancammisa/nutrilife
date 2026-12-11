"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileUp, Pencil, Plus, Trash2, X } from "lucide-react";
import { MealBlob } from "@/components/brand";
import type { PlanResult, ReviewedMeal } from "@/lib/diet-plan";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { BASE_CATEGORIES, categoryLabel } from "@/lib/allergens";

type Base = { id: string; name: string; category: string };
type DraftItem = { key: string; base_id: string; food: string; grams: number; choice_group: number | null };
type DraftMeal = { key: string; name: string; slot: "pranzo" | "cena"; items: DraftItem[] };

const MAX_BYTES = 4 * 1024 * 1024;
let seq = 0;
const k = () => `k${++seq}`;

// Le foto grandi del telefono si rimpiccioliscono qui (max 2000 px, JPG) prima dell'invio.
async function shrinkImage(file: File): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  if (file.size <= 1.5 * 1024 * 1024 && ["image/jpeg", "image/png", "image/webp"].includes(file.type)) return file;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
  return blob ? new File([blob], "piano.jpg", { type: "image/jpeg" }) : file;
}

// Usato da due persone con le stesse regole:
// - il cliente, per sé (piatti suoi, non verificati);
// - il nutrizionista collegato, per il paziente (piatti del paziente, già verificati).
export function DietPlanImport({
  bases,
  who,
  readPlan,
  savePlan,
}: {
  bases: Base[];
  who: "cliente" | "nutrizionista";
  readPlan: (formData: FormData) => Promise<PlanResult>;
  savePlan: (meals: ReviewedMeal[]) => Promise<{ error: string | null; ok: string | null }>;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [file, setFile] = useState<File | null>(null);
  const [privacy, setPrivacy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [meals, setMeals] = useState<DraftMeal[] | null>(null);

  const categoryOf = (id: string) => bases.find((b) => b.id === id)?.category ?? "";
  const nameOf = (id: string) => bases.find((b) => b.id === id)?.name ?? "";
  const byCategory = BASE_CATEGORIES.map((c) => ({ ...c, bases: bases.filter((b) => b.category === c.value) })).filter(
    (c) => c.bases.length > 0,
  );

  function read() {
    setError(null);
    setOk(null);
    start(async () => {
      if (!file) return setError("Scegli un PDF o una foto del piano.");
      const small = await shrinkImage(file);
      if (small.size > MAX_BYTES) return setError("Il file è troppo grande (massimo 4 MB).");
      const fd = new FormData();
      fd.set("file", small);
      if (privacy) fd.set("privacy", "on");
      // Se il server non risponde (tempo scaduto, rete), un messaggio chiaro invece della pagina di errore.
      let res: PlanResult;
      try {
        res = await readPlan(fd);
      } catch {
        return setError("La lettura non è riuscita (il server non ha risposto in tempo). Riprova, magari con una foto più leggera.");
      }
      if (!res.ok) return setError(res.error);
      setWarnings(res.plan.warnings);
      setMeals(
        res.plan.meals.map((m) => ({
          key: k(),
          name: m.name,
          slot: m.slot,
          items: m.items.map((i) => ({ key: k(), base_id: i.base_id ?? "", food: i.food, grams: i.grams, choice_group: i.choice_group })),
        })),
      );
      if (res.plan.meals.length === 0) setError("Non ho trovato pranzi o cene in questo piano.");
    });
  }

  function save() {
    if (!meals) return;
    setError(null);
    // Gli alimenti che non sono nel catalogo (senza base scelta) si saltano: non bloccano il salvataggio.
    const payload: ReviewedMeal[] = meals.map((m) => {
      const seen = new Set<string>();
      return {
        name: m.name,
        slot: m.slot,
        items: m.items
          .filter((i) => i.base_id && !seen.has(i.base_id) && seen.add(i.base_id))
          .map((i) => ({ base_id: i.base_id, grams: i.grams, choice_group: i.choice_group })),
      };
    });
    if (payload.some((m) => m.items.length === 0)) {
      return setError("Un piatto è rimasto senza basi del catalogo: aggiungine una o togli il piatto.");
    }
    start(async () => {
      let res: { error: string | null; ok: string | null };
      try {
        res = await savePlan(payload);
      } catch {
        return setError("Salvataggio non riuscito. Riprova.");
      }
      if (res.error) return setError(res.error);
      setOk(res.ok);
      setMeals(null);
      setFile(null);
      setWarnings([]);
      router.refresh();
    });
  }

  const patchMeal = (mk: string, patch: Partial<DraftMeal>) =>
    setMeals((ms) => ms!.map((m) => (m.key === mk ? { ...m, ...patch } : m)));
  const patchItem = (mk: string, ik: string, patch: Partial<DraftItem>) =>
    setMeals((ms) =>
      ms!.map((m) => (m.key === mk ? { ...m, items: m.items.map((i) => (i.key === ik ? { ...i, ...patch } : i)) } : m)),
    );

  return (
    <section className="flex flex-col gap-4 rounded-[28px] border bg-card p-5">
      <div className="flex flex-col gap-1">
        <h2 className="section-title">{who === "cliente" ? "Carica il tuo piano" : "Crea dal piano dieta"}</h2>
        <p className="text-sm text-muted-foreground">
          {who === "cliente"
            ? "Hai il piano del tuo nutrizionista? Carica il PDF o una foto: l'AI propone i piatti, tu li controlli e li confermi."
            : "Carica il PDF o una foto del piano: l'AI propone i piatti, tu li controlli e li confermi. Restano del paziente, già verificati da te."}
        </p>
      </div>

      {!meals && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="plan-file">PDF o foto del piano</Label>
            <input
              id="plan-file"
              type="file"
              accept="application/pdf,image/*"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="text-sm file:mr-3 file:h-11 file:rounded-full file:border-0 file:bg-ink file:px-4 file:font-semibold file:text-paper"
            />
          </div>
          <div className="flex items-start gap-3 rounded-[20px] bg-warning/10 p-3 text-sm">
            <Checkbox id="plan-privacy" checked={privacy} onCheckedChange={(v) => setPrivacy(v === true)} className="mt-0.5" />
            <Label htmlFor="plan-privacy" className="leading-relaxed font-normal">
              {who === "cliente"
                ? "Ho coperto nome, peso, esami e gli altri dati personali. Il file viene letto dall'AI e non viene salvato."
                : "Ho coperto nome, peso, esami e gli altri dati personali del paziente. Il file viene letto dall'AI e non viene salvato."}
            </Label>
          </div>
          <Button type="button" onClick={read} disabled={pending || !file || !privacy} className="h-12 rounded-full text-base">
            <FileUp aria-hidden />
            {pending ? "Lettura in corso… (fino a un minuto)" : "Leggi il piano"}
          </Button>
        </div>
      )}

      {meals && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Controlla i piatti</span>
            <h3 className="text-2xl font-semibold leading-tight">
              {meals.length === 1 ? "Ho trovato 1 piatto" : `Ho trovato ${meals.length} piatti`}
            </h3>
            <p className="text-sm text-muted-foreground">
              Controlla grammi e alternative. Togli quello che non ti serve. Nulla è salvato finché non premi Crea.
            </p>
          </div>

          {warnings.length > 0 && (
            <details className="rounded-[20px] bg-peach/40 px-4 py-3 text-sm">
              <summary className="cursor-pointer font-semibold">
                {warnings.length === 1 ? "1 nota dalla lettura" : `${warnings.length} note dalla lettura`}
              </summary>
              <ul className="mt-2 flex list-disc flex-col gap-1 pl-5">
                {warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </details>
          )}

          {meals.map((m) => (
            <MealReview
              key={m.key}
              meal={m}
              byCategory={byCategory}
              categoryOf={categoryOf}
              nameOf={nameOf}
              onMeal={(patch) => patchMeal(m.key, patch)}
              onItem={(ik, patch) => patchItem(m.key, ik, patch)}
              onRemoveItem={(ik) => patchMeal(m.key, { items: m.items.filter((x) => x.key !== ik) })}
              onRemoveMeal={() => setMeals((ms) => ms!.filter((x) => x.key !== m.key))}
              onAdd={() => patchMeal(m.key, { items: [...m.items, { key: k(), base_id: "", food: "", grams: 100, choice_group: null }] })}
            />
          ))}

          <div className="sticky bottom-3 z-10 flex items-center gap-3 rounded-full bg-white/90 p-2 shadow-lg backdrop-blur">
            <Button type="button" onClick={save} disabled={pending || meals.length === 0} className="h-12 flex-1 rounded-full text-base">
              {pending ? "Creazione…" : `Crea ${meals.length} ${meals.length === 1 ? "piatto" : "piatti"}`}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setMeals(null)} disabled={pending} className="h-12 rounded-full">
              Annulla
            </Button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {ok && (
        <p role="status" className="text-sm font-semibold text-ok">
          {ok}
        </p>
      )}
    </section>
  );
}

const TINT: Record<string, { dot: string; bg: string }> = {
  proteina: { dot: "bg-rose", bg: "bg-rose/20" },
  carboidrato: { dot: "bg-lemon", bg: "bg-lemon/30" },
  verdura: { dot: "bg-sage", bg: "bg-sage/25" },
  frutta: { dot: "bg-peach", bg: "bg-peach/30" },
  altro: { dot: "bg-sky", bg: "bg-sky/40" },
};

// Un piatto proposto: nome grande, momento, poi una sezione colorata per ogni parte del pasto.
// Le alternative di una parte stanno nella stessa sezione: "ne scegli una quando ordini".
// Gli alimenti senza base del catalogo vanno in fondo, in "Da abbinare", e non bloccano nulla.
function MealReview({
  meal: m,
  byCategory,
  categoryOf,
  nameOf,
  onMeal,
  onItem,
  onRemoveItem,
  onRemoveMeal,
  onAdd,
}: {
  meal: DraftMeal;
  byCategory: { value: string; label: string; bases: Base[] }[];
  categoryOf: (id: string) => string;
  nameOf: (id: string) => string;
  onMeal: (patch: Partial<DraftMeal>) => void;
  onItem: (ik: string, patch: Partial<DraftItem>) => void;
  onRemoveItem: (ik: string) => void;
  onRemoveMeal: () => void;
  onAdd: () => void;
}) {
  const matched = m.items.filter((i) => i.base_id);
  const pending = m.items.filter((i) => !i.base_id);
  // Parti: ogni gruppo di alternative è una parte; ogni base fissa è una parte da sola.
  const parts: { key: string; items: DraftItem[] }[] = [];
  for (const i of matched) {
    const found = i.choice_group != null ? parts.find((p) => p.items[0].choice_group === i.choice_group) : undefined;
    if (found) found.items.push(i);
    else parts.push({ key: i.key, items: [i] });
  }
  const order = (c: string) => BASE_CATEGORIES.findIndex((x) => x.value === c);
  parts.sort((a, b) => order(categoryOf(a.items[0].base_id)) - order(categoryOf(b.items[0].base_id)));
  const blob = parts.map((p) => ({ category: categoryOf(p.items[0].base_id) || "altro", grams: p.items[0].grams }));

  return (
    <article className="flex min-w-0 flex-col gap-4 rounded-[28px] border bg-white p-4 shadow-sm sm:p-5">
      <header className="flex flex-col gap-3">
        <div className="flex items-center gap-1">
          <label className="flex min-w-0 flex-1 items-center gap-2">
            <input
              aria-label="Nome del piatto"
              value={m.name}
              maxLength={60}
              onChange={(e) => onMeal({ name: e.target.value })}
              className="w-0 min-w-0 flex-1 truncate rounded-lg bg-transparent py-1 text-xl font-semibold outline-none focus:bg-muted/60 focus:px-2"
            />
            <Pencil className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </label>
          <Button type="button" variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={`Togli il piatto ${m.name}`} onClick={onRemoveMeal}>
            <Trash2 aria-hidden />
          </Button>
        </div>
        <div className="flex items-center justify-between gap-3">
          <div className="flex w-fit rounded-full bg-muted p-1 text-sm" role="radiogroup" aria-label="Momento">
            {(["pranzo", "cena"] as const).map((slot) => (
              <button
                key={slot}
                type="button"
                role="radio"
                aria-checked={m.slot === slot}
                onClick={() => onMeal({ slot })}
                className={`rounded-full px-4 py-1.5 font-semibold transition-colors ${m.slot === slot ? "bg-ink text-paper" : "text-muted-foreground"}`}
              >
                {slot === "pranzo" ? "Pranzo" : "Cena"}
              </button>
            ))}
          </div>
          {blob.length > 0 && <MealBlob items={blob} size={40} className="shrink-0" />}
        </div>
      </header>

      {parts.map((p) => {
        const cat = categoryOf(p.items[0].base_id) || "altro";
        const tint = TINT[cat] ?? TINT.altro;
        const choice = p.items.length > 1;
        return (
          <section key={p.key} className={`flex flex-col rounded-[20px] ${tint.bg} px-3 pt-2.5 pb-1`}>
            <div className="flex items-baseline justify-between gap-2 px-1 pb-1">
              <span className="flex items-center gap-2 text-sm font-semibold">
                <span className={`size-2.5 rounded-full ${tint.dot} ring-1 ring-ink/20`} aria-hidden />
                {categoryLabel(cat)}
              </span>
              {choice && <span className="text-right text-xs text-muted-foreground">{p.items.length} alternative, ne scegli una</span>}
            </div>
            <ul className="flex flex-col divide-y divide-ink/10">
              {p.items.map((i) => (
                <li key={i.key} className="flex items-center gap-2 py-1.5">
                  <span className="min-w-0 flex-1 px-1 text-base leading-tight break-words">{nameOf(i.base_id) || i.food}</span>
                  <Grams item={i} label={nameOf(i.base_id) || i.food} onChange={(g) => onItem(i.key, { grams: g })} />
                  <RemoveButton label={nameOf(i.base_id) || i.food} onClick={() => onRemoveItem(i.key)} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {pending.length > 0 && (
        <section className="flex flex-col gap-2 rounded-[20px] border border-dashed border-warning/50 px-3 py-2.5">
          <div className="px-1">
            <span className="text-sm font-semibold text-warning">Da abbinare</span>
            <p className="text-xs text-muted-foreground">
              Non sono nel catalogo. Scegli una base simile, oppure lasciali: verranno saltati.
            </p>
          </div>
          <ul className="flex flex-col gap-2">
            {pending.map((i) => (
              <li key={i.key} className="flex flex-col gap-1">
                {i.food && <span className="px-1 text-sm">{i.food}</span>}
                <div className="flex items-center gap-2">
                  <select
                    aria-label={`Base per ${i.food || "nuovo alimento"}`}
                    value=""
                    onChange={(e) => onItem(i.key, { base_id: e.target.value })}
                    className="h-10 w-0 min-w-0 flex-1 rounded-full border border-input bg-white px-3 text-sm"
                  >
                    <option value="">Abbina…</option>
                    {byCategory.map((c) => (
                      <optgroup key={c.value} label={c.label}>
                        {c.bases.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <Grams item={i} label={i.food || "nuovo alimento"} onChange={(g) => onItem(i.key, { grams: g })} />
                  <RemoveButton label={i.food || "nuovo alimento"} onClick={() => onRemoveItem(i.key)} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <button
        type="button"
        onClick={onAdd}
        className="inline-flex w-fit items-center gap-1.5 rounded-full px-2 py-1 text-sm font-semibold text-muted-foreground hover:text-foreground"
      >
        <Plus className="size-4" aria-hidden /> Aggiungi una base
      </button>
    </article>
  );
}

function Grams({ item, label, onChange }: { item: DraftItem; label: string; onChange: (g: number) => void }) {
  return (
    <span className="inline-flex h-9 shrink-0 items-center rounded-full border border-input bg-white pr-2.5 focus-within:ring-2 focus-within:ring-ink/30">
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={1000}
        aria-label={`Grammi di ${label}`}
        value={item.grams}
        onChange={(e) => onChange(Math.max(1, Math.min(1000, Number(e.target.value) || 0)))}
        className="num h-full w-12 rounded-full bg-transparent pl-3 text-right text-base outline-none"
      />
      <span className="pl-0.5 text-sm text-muted-foreground">g</span>
    </span>
  );
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Togli ${label}`}
      onClick={onClick}
      className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-ink/5 hover:text-foreground"
    >
      <X className="size-4" aria-hidden />
    </button>
  );
}
