import { PlainShell } from "@/components/plain-shell";
import { redirect } from "next/navigation";
import { getProfile } from "@/lib/auth";
import { signOut } from "@/app/actions";
import { Button } from "@/components/ui/button";

export default async function SospesoPage() {
  const profile = await getProfile();
  if (!profile) redirect("/accedi");
  if (profile.active) redirect("/home");

  return (
    <PlainShell>
      {/* Un solo gruppo: su desktop resta insieme nella colonna di sinistra. */}
      <div className="flex flex-col gap-8">
        <h1 className="text-3xl">Account non attivo</h1>
        <p className="text-muted-foreground">
          Il tuo account è sospeso. Contatta Nutridot per riattivarlo.
        </p>
        <form action={signOut}>
          <Button type="submit" variant="outline" className="rounded-full">
            Esci
          </Button>
        </form>
      </div>
    </PlainShell>
  );
}
