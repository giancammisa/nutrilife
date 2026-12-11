import { BadgeCheck } from "lucide-react";

// Bollino sui piatti verificati dal nutrizionista collegato.
// Compare solo se il piatto è verificato ADESSO (o lo era al momento dell'ordine, nello storico).
export function CheckedBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex w-fit items-center gap-1 rounded-full bg-ink px-2.5 py-0.5 text-xs font-semibold text-paper ${className}`}
    >
      <BadgeCheck className="size-3.5 text-lemon" aria-hidden />
      Verificato dal nutrizionista
    </span>
  );
}
