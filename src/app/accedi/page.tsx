import { AuthStage } from "@/components/auth-stage";
import { PlainShell } from "@/components/plain-shell";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getProfile, getUserId } from "@/lib/auth";
import { LoginForm } from "./login-form";

export const metadata = { title: "Accedi · Nutridot" };

// Chiave pubblica del CAPTCHA, letta a ogni apertura della pagina (non solo quando si costruisce l'app):
// scritta così di proposito, perché "process.env.NEXT_PUBLIC_…" verrebbe fissato al momento della build.
function captchaSiteKey(): string {
  const env = process.env;
  return (env["NEXT_PUBLIC_TURNSTILE_SITE_KEY"] ?? env["TURNSTILE_SITE_KEY"] ?? "").trim();
}

export default async function AccediPage({ searchParams }: PageProps<"/accedi">) {
  if (await getProfile()) redirect("/home");
  if (await getUserId()) redirect("/profilo-mancante");

  const { errore } = await searchParams;
  const initialError =
    errore === "link"
      ? "Il link è scaduto o è stato aperto su un altro dispositivo. Chiedi un nuovo codice da qui."
      : null;

  return (
    <PlainShell>
      <div className="flex flex-col gap-2">
        <h1 className="text-[2.4rem]">Accedi</h1>
        <p className="text-muted-foreground">Bentornato su Nutridot.</p>
      </div>
      <AuthStage photo="uva-rosa">
        <LoginForm initialError={initialError} captchaSiteKey={captchaSiteKey()} />
      </AuthStage>
      {/* SOLO SVILUPPO: scorciatoia per gli utenti di prova con password */}
      {process.env.NODE_ENV === "development" && (
        <Link
          href="/accedi/prova"
          className="glass w-fit self-center rounded-full px-4 py-2 text-sm font-medium hover:bg-white/90"
        >
          Account di prova (con password)
        </Link>
      )}
    </PlainShell>
  );
}
