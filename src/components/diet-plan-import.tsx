"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileUp, Plus, Trash2, X } from "lucide-react";
import type { PlanResult, ReviewedMeal } from "@/lib/diet-plan";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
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
          <p className="rounded-[20px] bg-lemon p-3 text-sm text-ink">
            <strong>Controlla prima di confermare:</strong> l&apos;AI può sbagliare a leggere. Togli con ✕ quello che
            non vuoi. Niente è salvato finché non premi &quot;Crea&quot;.
          </p>
          {warnings.length > 0 && (
            <ul className="flex list-disc flex-col gap-1 rounded-[20px] bg-warning/10 p-3 pl-7 text-sm">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}

          {meals.map((m) => (
            <MealReview
              key={m.key}
              meal={m}
              byCategory={byCategory}
              categoryOf={categoryOf}
              onMeal={(patch) => patchMeal(m.key, patch)}
              onItem={(ik, patch) => patchItem(m.key, ik, patch)}
              onRemoveItem={(ik) => patchMeal(m.key, { items: m.items.filter((x) => x.key !== ik) })}
              onRemoveMeal={() => setMeals((ms) => ms!.filter((x) => x.key !== m.key))}
              onAdd={() => patchMeal(m.key, { items: [...m.items, { key: k(), base_id: "", food: "", grams: 100, choice_group: null }] })}
            />
          ))}

          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={save} disabled={pending || meals.length === 0} className="h-12 rounded-full text-base">
              {pending ? "Creazione…" : `Crea ${meals.length} ${meals.length === 1 ? "piatto" : "piatti"}`}
            </Button>
            <Button type="button" variant="outline" onClick={() => setMeals(null)} disabled={pending} className="h-12 rounded-full">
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

// Un piatto proposto, compatto: una riga per ogni parte del pasto.
// Le alternative ("riso basmati / integrale / venere…") stanno insieme in una sola parte, come etichette.
function MealReview({
  meal: m,
  byCategory,
  categoryOf,
  onMeal,
  onItem,
  onRemoveItem,
  onRemoveMeal,
  onAdd,
}: {
  meal: DraftMeal;
  byCategory: { value: string; label: string; bases: Base[] }[];
  categoryOf: (id: string) => string;
  onMeal: (patch: Partial<DraftMeal>) => void;
  onItem: (ik: string, patch: Partial<DraftItem>) => void;
  onRemoveItem: (ik: string) => void;
  onRemoveMeal: () => void;
  onAdd: () => void;
}) {
  // Parti: ogni gruppo di alternative è una parte; ogni base fissa è una parte da sola.
  const parts: { key: string; items: DraftItem[] }[] = [];
  for (const i of m.items) {
    const found = i.choice_group != null ? parts.find((p) => p.items[0].choice_group === i.choice_group) : undefined;
    if (found) found.items.push(i);
    else parts.push({ key: i.key, items: [i] });
  }
  const skipped = m.items.filter((i) => !i.base_id && i.food).length;

  return (
    <div className="flex flex-col gap-3 rounded-[24px] border bg-white/60 p-4">
      <div className="flex items-center gap-2">
        <Input
          aria-label="Nome del piatto"
          value={m.name}
          maxLength={60}
          onChange={(e) => onMeal({ name: e.target.value })}
          className="h-11 min-w-0 flex-1 text-base font-semibold"
        />
        <select
          aria-label="Momento"
          value={m.slot}
          onChange={(e) => onMeal({ slot: e.target.value as "pranzo" | "cena" })}
          className="h-11 rounded-lg border border-input bg-white/70 px-2 text-base"
        >
          <option value="pranzo">Pranzo</option>
          <option value="cena">Cena</option>
        </select>
        <Button type="button" variant="ghost" size="icon" aria-label={`Togli ${m.name}`} onClick={onRemoveMeal}>
          <Trash2 aria-hidden />
        </Button>
      </div>

      {parts.map((p) => {
        const matched = p.items.find((i) => i.base_id);
        const label = matched ? categoryLabel(categoryOf(matched.base_id)) : "Da scegliere";
        const choice = p.items.filter((i) => i.base_id).length > 1;
        return (
          <div key={p.key} className="flex flex-col gap-2 border-t pt-3">
            <span className="text-xs font-semibold uppercase text-muted-foreground">
              {label}
              {choice && " · a scelta, ne ordini una"}
            </span>
            <div className="flex flex-wrap gap-2">
              {p.items.map((i) => (
                <Chip
                  key={i.key}
                  item={i}
                  name={i.base_id ? (byCategory.flatMap((c) => c.bases).find((b) => b.id === i.base_id)?.name ?? i.food) : null}
                  byCategory={byCategory}
                  onChange={(patch) => onItem(i.key, patch)}
                  onRemove={() => onRemoveItem(i.key)}
                />
              ))}
            </div>
          </div>
        );
      })}

      {skipped > 0 && (
        <p className="text-xs text-muted-foreground">
          Gli alimenti tratteggiati non sono nel catalogo: scegli una base oppure lasciali, verranno saltati.
        </p>
      )}
      <Button type="button" variant="outline" size="sm" className="self-start rounded-full" onClick={onAdd}>
        <Plus aria-hidden /> Aggiungi una base
      </Button>
    </div>
  );
}

function Chip({
  item: i,
  name,
  byCategory,
  onChange,
  onRemove,
}: {
  item: DraftItem;
  name: string | null;
  byCategory: { value: string; label: string; bases: Base[] }[];
  onChange: (patch: Partial<DraftItem>) => void;
  onRemove: () => void;
}) {
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1 rounded-full border py-1 pr-1 pl-3 text-sm ${name ? "bg-white" : "border-dashed bg-muted/60"}`}
    >
      {name ? (
        <span className="truncate font-medium">{name}</span>
      ) : (
        <select
          aria-label={`Base per ${i.food || "nuovo alimento"}`}
          value=""
          onChange={(e) => onChange({ base_id: e.target.value })}
          className="h-8 max-w-40 truncate rounded-full bg-transparent text-sm text-muted-foreground"
        >
          <option value="">{i.food ? `${i.food}: scegli…` : "Scegli la base…"}</option>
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
      )}
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={1000}
        aria-label={`Grammi di ${name ?? i.food}`}
        value={i.grams}
        onChange={(e) => onChange({ grams: Math.max(1, Math.min(1000, Number(e.target.value) || 0)) })}
        className="h-8 w-14 rounded-full border bg-white/80 px-2 text-right text-sm"
      />
      <span className="text-muted-foreground">g</span>
      <button
        type="button"
        aria-label={`Togli ${name ?? i.food}`}
        onClick={onRemove}
        className="inline-flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
      >
        <X className="size-4" aria-hidden />
      </button>
    </span>
  );
}
