import Link from "next/link";
import { Wordmark } from "@/components/brand";

// Cornice delle pagine fuori dalle aree riservate (accesso, benvenuto, invito…).
export function PlainShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="sticky top-0 z-30 border-b border-ink/5 bg-white/45 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-md items-center justify-between px-5 py-3 lg:max-w-6xl lg:px-10">
          <Link href="/" aria-label="Nutridot, pagina iniziale" className="text-lg">
            <Wordmark />
          </Link>
          <span className="glass rounded-full px-3 py-1 text-xs font-medium">Cucina 3.0</span>
        </div>
      </header>
      {/* Desktop: introduzione a sinistra, modulo a destra, al centro dello schermo. Telefono: una colonna. */}
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-8 px-5 pt-10 pb-16 lg:grid lg:max-w-6xl lg:grid-cols-2 lg:content-center lg:items-center lg:gap-x-16 lg:gap-y-6 lg:px-10 lg:py-16 lg:[&_h1]:text-6xl">
        {children}
      </main>
    </div>
  );
}
