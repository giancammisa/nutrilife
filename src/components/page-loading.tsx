import { Wordmark } from "@/components/brand";

// Si vede subito al tocco, mentre la pagina vera arriva dal server.
// Stessa cornice delle aree riservate (intestazione, titolo, schede), in versione "vuota".
export function PageLoading() {
  return (
    <div className="flex flex-1 flex-col" aria-busy="true">
      <header className="sticky top-0 z-50 border-b border-ink/5 bg-white/45 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-md items-center justify-between gap-3 px-5 py-3 lg:max-w-6xl lg:px-10">
          <span className="text-lg">
            <Wordmark />
          </span>
          <span className="size-9 rounded-full bg-ink/10" />
        </div>
        <div className="h-0.5 w-full overflow-hidden">
          <div className="h-full w-1/3 loading-bar bg-ink" />
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-5 px-5 pt-7 pb-14 lg:max-w-6xl lg:px-10 lg:pt-10">
        <p className="sr-only" role="status">
          Caricamento…
        </p>
        <div className="h-10 w-2/3 animate-pulse rounded-full bg-ink/10" />
        <div className="h-4 w-full animate-pulse rounded-full bg-ink/5" />
        <div className="flex flex-col gap-3 lg:grid lg:grid-cols-2 lg:gap-6">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-32 animate-pulse rounded-[28px] bg-white/70" style={{ animationDelay: `${i * 120}ms` }} />
          ))}
        </div>
      </main>
    </div>
  );
}
