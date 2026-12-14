import Link from "next/link";
import { Button } from "@/components/ui/button";
import type { Role } from "@/lib/auth";

type Kitchen = { id: string; name: string };

// Scelta della gastronomia nell'area cucina.
// Admin: elenco a tendina con tutte le gastronomie e avviso che sta guardando la vista di un'altra cucina.
// Cucina collegata a più gastronomie: pulsanti, come prima.
// Il modulo usa GET: funziona anche senza JavaScript.
export function KitchenPicker({
  role,
  kitchens,
  current,
  action,
  day,
}: {
  role: Role;
  kitchens: Kitchen[];
  current: Kitchen;
  /** Pagina da aprire con la gastronomia scelta, es. "/cucina". */
  action: string;
  /** Giorno da mantenere quando si cambia gastronomia (solo pagina ordini). */
  day?: string;
}) {
  if (role === "admin") {
    return (
      <div className="flex flex-col gap-3 rounded-[20px] bg-lemon/60 p-4 text-ink">
        <p className="text-sm">
          Stai vedendo la dashboard di <strong>{current.name}</strong> come admin. Quello che fai qui (per esempio
          &ldquo;Segna pronto&rdquo;) vale davvero, come se lo facesse la cucina.
        </p>
        <form method="get" action={action} className="flex flex-wrap items-center gap-2">
          <label htmlFor="cucina" className="sr-only">
            Gastronomia
          </label>
          <select
            id="cucina"
            name="cucina"
            defaultValue={current.id}
            className="h-10 min-w-0 flex-1 rounded-full border border-ink/20 bg-background px-4 text-base sm:max-w-sm"
          >
            {kitchens.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}
              </option>
            ))}
          </select>
          {day && <input type="hidden" name="giorno" value={day} />}
          <Button type="submit" size="sm" className="h-10 rounded-full px-4">
            Apri
          </Button>
        </form>
      </div>
    );
  }

  if (kitchens.length < 2) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {kitchens.map((k) => (
        <Button key={k.id} asChild size="sm" variant={k.id === current.id ? "default" : "outline"} className="rounded-full">
          <Link href={`${action}?cucina=${k.id}${day ? `&giorno=${day}` : ""}`}>{k.name}</Link>
        </Button>
      ))}
    </div>
  );
}
