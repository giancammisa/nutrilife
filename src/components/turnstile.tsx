"use client";

import { useCallback, useEffect, useRef } from "react";

// CAPTCHA invisibile di Cloudflare (Turnstile) contro i bot che chiedono codici di accesso.
// Di solito la persona non vede niente; solo se Cloudflare ha un dubbio compare un riquadro da spuntare.
// Il "gettone" che produce va a Supabase, che lo controlla con la chiave segreta (impostata in Supabase).
// Senza NEXT_PUBLIC_TURNSTILE_SITE_KEY non fa nulla: l'accesso funziona come prima.

type TurnstileApi = {
  render: (el: HTMLElement, options: Record<string, unknown>) => string;
  execute: (id: string) => void;
  reset: (id: string) => void;
  remove: (id: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";

let loading: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = SCRIPT_SRC;
      script.async = true;
      script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile")));
      script.onerror = () => {
        loading = null;
        reject(new Error("turnstile"));
      };
      document.head.appendChild(script);
    });
  }
  return loading;
}

type Pending = { resolve: (token: string) => void; reject: (e: Error) => void };

// Restituisce il riquadro da mettere nel modulo e getToken(), da chiamare all'invio.
// getToken() dà "" se il CAPTCHA non è configurato.
export function useTurnstile() {
  const boxRef = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const pending = useRef<Pending | null>(null);

  // Carica lo script già all'apertura della pagina, così all'invio è pronto.
  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;
    loadTurnstile().catch(() => {});
    return () => {
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = null;
    };
  }, []);

  const getToken = useCallback(async (): Promise<string> => {
    if (!TURNSTILE_SITE_KEY) return "";
    const api = await loadTurnstile();
    if (!boxRef.current) throw new Error("turnstile");

    const result = new Promise<string>((resolve, reject) => {
      pending.current = { resolve, reject };
    });

    if (!widgetId.current) {
      widgetId.current = api.render(boxRef.current, {
        sitekey: TURNSTILE_SITE_KEY,
        execution: "execute",
        appearance: "interaction-only",
        language: "it",
        callback: (token: string) => pending.current?.resolve(token),
        "error-callback": () => {
          pending.current?.reject(new Error("turnstile"));
          return true;
        },
        "expired-callback": () => {
          if (widgetId.current) window.turnstile?.reset(widgetId.current);
        },
      });
    } else {
      // Ogni gettone vale una volta sola: se ne chiede uno nuovo
      api.reset(widgetId.current);
    }
    api.execute(widgetId.current);

    // Se dopo un minuto non arriva niente, meglio dirlo che restare fermi
    const timeout = new Promise<string>((_, reject) => setTimeout(() => reject(new Error("turnstile")), 60_000));
    return Promise.race([result, timeout]);
  }, []);

  return { boxRef, getToken };
}
