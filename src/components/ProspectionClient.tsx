"use client";

import { FormEvent, useEffect, useState } from "react";

type Mode = "recruiters" | "finder" | "verifier";

type HunterEmail = {
  value: string;
  type: string | null;
  confidence: number;
  first_name: string | null;
  last_name: string | null;
  position: string | null;
  department: string | null;
  phone_number?: string | null;
  verification_status?: string | null;
};

type SearchResult = {
  organization?: string;
  domain?: string;
  pattern?: string;
  company_phones?: string[];
  emails?: HunterEmail[];
};

type FinderResult = {
  email: string | null;
  score: number;
  first_name: string | null;
  last_name: string | null;
  position: string | null;
  company: string | null;
  domain: string | null;
  phone_number: string | null;
  verification_status: string | null;
};

type VerifierResult = {
  email: string;
  status: string | null;
  score: number;
};

type AccountStatus = {
  hunter: {
    searches_remaining: number | null;
    credits_remaining: number | null;
  };
};

const MODES: { id: Mode; label: string; hint: string }[] = [
  {
    id: "recruiters",
    label: "Recruteurs",
    hint: "Entre une entreprise, récupère les contacts RH.",
  },
  {
    id: "finder",
    label: "Une personne",
    hint: "Tu as un nom ? On cherche son email pro.",
  },
  {
    id: "verifier",
    label: "Vérifier",
    hint: "Contrôle si un email a des chances d’arriver.",
  },
];

function statusLabel(status: string | null | undefined) {
  if (status === "valid") return "Vérifié";
  if (status === "accept_all") return "Accepté partout";
  if (status === "invalid") return "Invalide";
  if (status === "unknown") return "Incertain";
  return status || "Non vérifié";
}

export default function ProspectionClient() {
  const [mode, setMode] = useState<Mode>("recruiters");
  const [query, setQuery] = useState("");
  const [department, setDepartment] = useState("hr");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [domain, setDomain] = useState("");
  const [emailToCheck, setEmailToCheck] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [credits, setCredits] = useState<number | null>(null);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [finder, setFinder] = useState<FinderResult | null>(null);
  const [verifier, setVerifier] = useState<VerifierResult | null>(null);

  async function refreshCredits() {
    try {
      const response = await fetch("/api/account");
      const body = (await response.json()) as AccountStatus;
      const remaining =
        body.hunter?.credits_remaining ?? body.hunter?.searches_remaining;
      if (typeof remaining === "number") setCredits(Math.round(remaining));
    } catch {
      // le compteur reste masqué si Hunter ne répond pas
    }
  }

  useEffect(() => {
    void refreshCredits();
  }, []);

  async function copyValue(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
      window.setTimeout(() => setCopied(""), 1600);
    } catch {
      setCopied("");
    }
  }

  function resetOutputs() {
    setError("");
    setResult(null);
    setFinder(null);
    setVerifier(null);
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    resetOutputs();
    setLoading(true);

    try {
      if (mode === "recruiters") {
        const q = query.trim();
        if (!q) throw new Error("Entre une entreprise ou un domaine.");
        const params = new URLSearchParams({ q });
        if (department) params.set("department", department);
        const endpoint =
          department === "hr"
            ? `/api/recruiters?q=${encodeURIComponent(q)}`
            : `/api/search?${params}`;
        const response = await fetch(endpoint);
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Recherche impossible");
        setResult(body.data ?? {});
        void refreshCredits();
      }

      if (mode === "finder") {
        if (!firstName.trim() || !lastName.trim() || !domain.trim()) {
          throw new Error("Indique le prénom, le nom et le site de l’entreprise.");
        }
        const params = new URLSearchParams({
          first_name: firstName.trim(),
          last_name: lastName.trim(),
          domain: domain.trim(),
        });
        const response = await fetch(`/api/email-finder?${params}`);
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Recherche impossible");
        setFinder(body.data ?? null);
        void refreshCredits();
      }

      if (mode === "verifier") {
        const email = emailToCheck.trim();
        if (!email.includes("@")) throw new Error("Entre un email complet.");
        const response = await fetch(
          `/api/email-verifier?email=${encodeURIComponent(email)}`,
        );
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Vérification impossible");
        setVerifier(body.data ?? null);
        void refreshCredits();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur inconnue");
    } finally {
      setLoading(false);
    }
  }

  const emails = result?.emails ?? [];
  const companyPhones = result?.company_phones ?? [];
  const activeMode = MODES.find((item) => item.id === mode) ?? MODES[0];

  return (
    <div className="min-h-screen">
      <header className="border-b border-line bg-paper/90">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-teal text-sm font-semibold text-white">
              R
            </span>
            <div>
              <p className="font-display text-xl leading-none">Relio</p>
              <p className="text-xs text-muted">Contacts recruteurs</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {credits !== null && (
              <p className="rounded-full bg-teal-soft px-3 py-1 text-xs font-medium text-teal-dark">
                {credits} {credits > 1 ? "recherches restantes" : "recherche restante"}
              </p>
            )}
            <button
              type="button"
              onClick={async () => {
                await fetch("/api/auth/logout", { method: "POST" });
                window.location.href = "/login";
              }}
              className="rounded-full border border-line px-3 py-1 text-xs font-medium hover:border-teal"
            >
              Sortir
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-10 md:py-14">
        <p className="text-sm font-medium uppercase tracking-[0.18em] text-teal">
          Pour tes candidatures
        </p>
        <h1 className="font-display mt-3 max-w-2xl text-4xl leading-tight md:text-5xl">
          Trouve l’email du recruteur, sans tourner en rond.
        </h1>
        <p className="mt-4 max-w-2xl text-base text-muted md:text-lg">
          Relio aide tes proches à récupérer les contacts RH d’une entreprise,
          l’email d’une personne précise, et à vérifier une adresse avant d’écrire.
        </p>

        <div className="mt-8 grid gap-3 md:grid-cols-3">
          {MODES.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setMode(item.id);
                resetOutputs();
              }}
              className={`rounded-2xl border px-4 py-4 text-left transition ${
                mode === item.id
                  ? "border-teal bg-paper shadow-sm"
                  : "border-line bg-paper/60 hover:border-teal/40"
              }`}
            >
              <p className="font-semibold">{item.label}</p>
              <p className="mt-1 text-sm text-muted">{item.hint}</p>
            </button>
          ))}
        </div>

        <form
          onSubmit={onSubmit}
          className="mt-6 rounded-3xl border border-line bg-paper p-5 shadow-sm md:p-6"
        >
          <p className="text-sm text-muted">{activeMode.hint}</p>

          {mode === "recruiters" && (
            <div className="mt-4 grid gap-4 md:grid-cols-[1fr_220px]">
              <label className="block">
                <span className="mb-2 block text-sm font-medium">
                  Entreprise ou domaine
                </span>
                <input
                  type="text"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="ex. Capgemini ou capgemini.com"
                  className="w-full rounded-2xl border border-line bg-stone px-4 py-3 outline-none ring-teal/30 focus:ring-2"
                />
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-medium">Service</span>
                <select
                  value={department}
                  onChange={(event) => setDepartment(event.target.value)}
                  className="w-full rounded-2xl border border-line bg-stone px-4 py-3 outline-none ring-teal/30 focus:ring-2"
                >
                  <option value="">Tous</option>
                  <option value="hr">RH</option>
                  <option value="executive">Direction</option>
                  <option value="sales">Commercial</option>
                  <option value="marketing">Marketing</option>
                  <option value="it">IT</option>
                  <option value="finance">Finance</option>
                  <option value="support">Support</option>
                </select>
              </label>
            </div>
          )}

          {mode === "finder" && (
            <div className="mt-4 grid gap-4 md:grid-cols-3">
              <label className="block">
                <span className="mb-2 block text-sm font-medium">Prénom</span>
                <input
                  type="text"
                  value={firstName}
                  onChange={(event) => setFirstName(event.target.value)}
                  placeholder="Marie"
                  className="w-full rounded-2xl border border-line bg-stone px-4 py-3 outline-none ring-teal/30 focus:ring-2"
                />
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-medium">Nom</span>
                <input
                  type="text"
                  value={lastName}
                  onChange={(event) => setLastName(event.target.value)}
                  placeholder="Martin"
                  className="w-full rounded-2xl border border-line bg-stone px-4 py-3 outline-none ring-teal/30 focus:ring-2"
                />
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-medium">
                  Site de l’entreprise
                </span>
                <input
                  type="text"
                  value={domain}
                  onChange={(event) => setDomain(event.target.value)}
                  placeholder="capgemini.com"
                  className="w-full rounded-2xl border border-line bg-stone px-4 py-3 outline-none ring-teal/30 focus:ring-2"
                />
              </label>
            </div>
          )}

          {mode === "verifier" && (
            <label className="mt-4 block">
              <span className="mb-2 block text-sm font-medium">Email à vérifier</span>
              <input
                type="email"
                value={emailToCheck}
                onChange={(event) => setEmailToCheck(event.target.value)}
                placeholder="marie.martin@capgemini.com"
                className="w-full rounded-2xl border border-line bg-stone px-4 py-3 outline-none ring-teal/30 focus:ring-2"
              />
            </label>
          )}

          <button
            type="submit"
            disabled={loading}
            className="mt-5 w-full rounded-2xl bg-teal px-5 py-3 font-semibold text-white transition hover:bg-teal-dark disabled:cursor-wait disabled:opacity-70 md:w-auto"
          >
            {loading ? "Recherche en cours..." : "Lancer la recherche"}
          </button>
        </form>

        {error && (
          <p className="mt-6 rounded-2xl border border-coral/30 bg-coral-soft px-4 py-3 text-sm text-coral">
            {error}
          </p>
        )}

        {result && (
          <section className="mt-8">
            <div className="rounded-3xl border border-line bg-paper p-5">
              <p className="font-display text-2xl">
                {result.organization || "Entreprise"}
              </p>
              <p className="mt-1 text-sm text-muted">
                {result.domain || "Domaine inconnu"}
                {result.pattern ? ` · format ${result.pattern}` : ""}
              </p>
              <p className="mt-3 text-sm">
                {emails.length}{" "}
                {department === "hr"
                  ? emails.length > 1
                    ? "recruteurs trouvés"
                    : "recruteur trouvé"
                  : emails.length > 1
                    ? "contacts trouvés"
                    : "contact trouvé"}
              </p>
              {companyPhones.length > 0 && (
                <div className="mt-4 rounded-2xl bg-teal-soft px-4 py-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-teal-dark">
                    Standard de l’entreprise
                  </p>
                  <ul className="mt-2 space-y-1">
                    {companyPhones.map((phone) => (
                      <li key={phone}>
                        <a
                          href={`tel:${phone.replace(/\s/g, "")}`}
                          className="font-semibold text-teal-dark hover:underline"
                        >
                          {phone}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {emails.length === 0 ? (
              <p className="mt-4 text-muted">
                Aucun recruteur trouvé pour cette entreprise.
              </p>
            ) : (
              <ul className="mt-4 grid gap-3">
                {emails.map((email) => {
                  const name =
                    [email.first_name, email.last_name].filter(Boolean).join(" ") ||
                    "Nom inconnu";
                  return (
                    <li
                      key={email.value}
                      className="rounded-3xl border border-line bg-paper p-5"
                    >
                      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                        <div>
                          <p className="font-semibold">{name}</p>
                          <p className="text-sm text-muted">
                            {email.position || "Poste non précisé"}
                          </p>
                          <p className="mt-2 font-medium text-teal-dark">
                            {email.value}
                          </p>
                          {email.phone_number && (
                            <a
                              href={`tel:${email.phone_number.replace(/\s/g, "")}`}
                              className="mt-1 inline-block text-sm text-ink hover:underline"
                            >
                              {email.phone_number}
                            </a>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-stone px-3 py-1 text-xs text-muted">
                            Score {email.confidence}
                          </span>
                          <span className="rounded-full bg-teal-soft px-3 py-1 text-xs text-teal-dark">
                            {statusLabel(email.verification_status)}
                          </span>
                          <button
                            type="button"
                            onClick={() => copyValue(email.value)}
                            className="rounded-full border border-line px-3 py-1 text-xs font-medium hover:border-teal"
                          >
                            {copied === email.value ? "Copié" : "Copier"}
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {finder && (
          <section className="mt-8 rounded-3xl border border-line bg-paper p-5">
            {finder.email ? (
              <>
                <p className="font-display text-2xl">
                  {[finder.first_name, finder.last_name].filter(Boolean).join(" ")}
                </p>
                <p className="mt-1 text-sm text-muted">
                  {finder.position || "Poste non précisé"}
                  {finder.company ? ` · ${finder.company}` : ""}
                </p>
                <p className="mt-3 font-medium text-teal-dark">{finder.email}</p>
                {finder.phone_number && (
                  <p className="mt-1 text-sm">{finder.phone_number}</p>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  <span className="rounded-full bg-stone px-3 py-1 text-xs text-muted">
                    Score {finder.score}
                  </span>
                  <span className="rounded-full bg-teal-soft px-3 py-1 text-xs text-teal-dark">
                    {statusLabel(finder.verification_status)}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyValue(finder.email || "")}
                    className="rounded-full border border-line px-3 py-1 text-xs font-medium hover:border-teal"
                  >
                    {copied === finder.email ? "Copié" : "Copier"}
                  </button>
                </div>
              </>
            ) : (
              <p className="text-muted">Aucun email trouvé pour cette personne.</p>
            )}
          </section>
        )}

        {verifier && (
          <section className="mt-8 rounded-3xl border border-line bg-paper p-5">
            <p className="font-display text-2xl">{verifier.email}</p>
            <p className="mt-2 text-muted">
              Statut : {statusLabel(verifier.status)} · score {verifier.score}
            </p>
          </section>
        )}
      </main>
    </div>
  );
}
