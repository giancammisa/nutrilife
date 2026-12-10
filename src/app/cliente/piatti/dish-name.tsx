"use client";

import { useActionState, useState } from "react";
import { Check, Pencil, X } from "lucide-react";
import { renameDish } from "../actions";
import type { FormState } from "@/lib/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

// Nome del piatto con la matita accanto: un tocco e il nome si modifica sul posto.
export function DishName({ id, name }: { id: string; name: string }) {
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useActionState<FormState, FormData>(
    async (prev, formData) => {
      const result = await renameDish(prev, formData);
      if (result.ok) setEditing(false); // salvato: si torna al nome normale
      return result;
    },
    { error: null, ok: null },
  );

  if (!editing) {
    return (
      <div className="flex items-center gap-1">
        <h2 className="section-title">{name}</h2>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-9 shrink-0 rounded-full text-muted-foreground"
          aria-label={`Modifica il nome di ${name}`}
          onClick={() => setEditing(true)}
        >
          <Pencil className="size-4" aria-hidden />
        </Button>
      </div>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-1">
      <input type="hidden" name="template_id" value={id} />
      <div className="flex items-center gap-1">
        <Input
          name="name"
          required
          maxLength={60}
          defaultValue={name}
          autoFocus
          aria-label="Nome del piatto"
          className="h-11 text-base"
        />
        <Button type="submit" size="icon" className="size-10 shrink-0 rounded-full" disabled={pending} aria-label="Salva il nome">
          <Check className="size-4" aria-hidden />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-10 shrink-0 rounded-full"
          disabled={pending}
          aria-label="Annulla"
          onClick={() => setEditing(false)}
        >
          <X className="size-4" aria-hidden />
        </Button>
      </div>
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
    </form>
  );
}
