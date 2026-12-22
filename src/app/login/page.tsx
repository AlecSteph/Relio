"use client";

import { FormEvent, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";

/** N'accepte qu'un chemin du site : "//site-pirate.com" ou "/\site" renvoient vers "/". */
function safeNextPath(raw: string | null) {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  try {
    const url = new URL(raw, window.location.origin);
    if (url.origin !== window.location.origin) return "/";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(body.error || "Connexion impossible");
      }
      router.replace(safeNextPath(searchParams.get("next")));
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur inconnue");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-md rounded-3xl border border-line bg-paper p-6 shadow-sm md:p-8">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-teal text-sm font-semibold text-white">
            R
          </span>
          <div>
            <p className="font-display text-xl leading-none">Relio</p>
            <p className="text-xs text-muted">Accès privé</p>
          </div>
        </div>

        <h1 className="font-display mt-6 text-3xl">Entre la clé d’accès</h1>
        <p className="mt-2 text-sm text-muted">
          Cette page protège les recherches et les crédits API.
        </p>

        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          <label className="block">
            <span className="mb-2 block text-sm font-medium">Clé d’accès</span>
            <input
              type="password"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              autoComplete="current-password"
              placeholder="Clé d’accès"
              className="w-full rounded-2xl border border-line bg-stone px-4 py-3 outline-none ring-teal/30 focus:ring-2"
            />
          </label>

          {error && (
            <p className="rounded-2xl border border-coral/30 bg-coral-soft px-4 py-3 text-sm text-coral">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading || !code.trim()}
            className="w-full rounded-2xl bg-teal px-5 py-3 font-semibold text-white transition hover:bg-teal-dark disabled:cursor-wait disabled:opacity-70"
          >
            {loading ? "Vérification..." : "Entrer"}
          </button>
        </form>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
