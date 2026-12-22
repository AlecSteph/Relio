"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import type {
  AccountStatus,
  AiSearchResponse,
  Contact,
  ContactSearchResponse,
  EmailFinderResult,
  EmailVerifierResult,
} from "@/lib/types";
import { apiGet, downloadCsv, statusLabel, statusTone } from "./api";
import ContactCard from "./ContactCard";
import { COUNTRIES, DEFAULT_COUNTRY } from "@/lib/countries";

type Mode = "recruiters" | "finder" | "verifier";

const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: "recruiters", label: "Une entreprise", hint: "Recruteurs, RH et décideurs, avec email, LinkedIn et téléphone." },
  { id: "finder", label: "Une personne", hint: "Un nom ou un lien LinkedIn : on cherche son email pro." },
  { id: "verifier", label: "Vérifier", hint: "Contrôle si un email a des chances d'arriver." },
];

const DEPARTMENTS: { value: string; label: string }[] = [
  { value: "hr", label: "Recrutement / RH" },
  { value: "all", label: "Tous les services" },
  { value: "executive", label: "Direction" },
  { value: "management", label: "Managers" },
  { value: "it", label: "IT / Tech" },
  { value: "sales", label: "Commercial" },
  { value: "marketing", label: "Marketing" },
  { value: "communication", label: "Communication" },
  { value: "finance", label: "Finance" },
  { value: "operations", label: "Opérations" },
  { value: "support", label: "Support client" },
];

const VERDICT: Record<string, string> = {
  valid: "L'adresse existe : tu peux écrire.",
  accept_all:
    "Le serveur accepte toutes les adresses : impossible de confirmer. Risque moyen, à tenter si le format est bon.",
  invalid: "Adresse invalide : ne l'utilise pas.",
  unknown: "Le serveur n'a pas répondu clairement. Résultat incertain.",
  webmail: "Adresse de messagerie personnelle (Gmail, Outlook…).",
  disposable: "Adresse jetable : à éviter.",
};

const input =
  "w-full rounded-2xl border border-line bg-stone px-4 py-3 outline-none ring-teal/30 focus:ring-2";
const smallButton =
  "rounded-full border border-line px-3 py-1 text-xs font-medium transition hover:border-teal";

function finderToContact(result: EmailFinderResult): Contact {
  const fullName = [result.first_name, result.last_name].filter(Boolean).join(" ") || null;
  return {
    id: `finder:${result.email ?? fullName ?? "personne"}`,
    first_name: result.first_name,
    last_name: result.last_name,
    full_name: fullName,
    position: [result.position, result.company].filter(Boolean).join(" · ") || null,
    department: null,
    seniority: null,
    decision_maker: false,
    role: "other",
    email: result.email,
    email_origin: result.email ? "found" : "none",
    confidence: result.score,
    verification_status: result.verification_status,
    phone: result.phone_number,
    linkedin_url: result.linkedin_url,
    twitter_url: result.twitter_url,
    profile_search_url: result.profile_search_url,
    sources_count: 0,
    source: result.source,
    source_url: null,
    snov_email_hash: null,
  };
}

const PROVIDER_LABEL: Record<string, string> = {
  hunter: "Hunter",
  snov: "Snov",
  site: "site de l’entreprise",
  annuaire: "annuaire officiel",
  ia: "recherche IA",
};

function personKey(contact: Contact) {
  if (contact.email && contact.email_origin === "found") return `e:${contact.email.toLowerCase()}`;
  const name = `${contact.first_name ?? ""} ${contact.last_name ?? ""}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  return name ? `n:${name}` : contact.id;
}

/** Résultat vide, pour afficher la recherche IA même quand les bases ne trouvent rien. */
function emptyResult(query: string, department: string): ContactSearchResponse {
  return {
    query,
    department,
    deep: false,
    company: {
      name: query,
      domain: null,
      website: null,
      pattern: null,
      pattern_source: null,
      legal_name: null,
      siren: null,
      address: null,
      registry_url: null,
      careers_url: null,
      description: null,
      industry: null,
      size: null,
      location: null,
      phones: [],
      linkedin_url: null,
    },
    contacts: [],
    generic_emails: [],
    links: [],
    providers: [],
    notes: [],
    hunter_credits_used: null,
    cached: false,
  };
}

export default function ProspectionClient() {
  const [mode, setMode] = useState<Mode>("recruiters");
  const [query, setQuery] = useState("");
  const [department, setDepartment] = useState("hr");
  const [deep, setDeep] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [company, setCompany] = useState("");
  const [linkedin, setLinkedin] = useState("");
  const [emailToCheck, setEmailToCheck] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [credits, setCredits] = useState<number | null>(null);
  const [result, setResult] = useState<ContactSearchResponse | null>(null);
  const [finder, setFinder] = useState<EmailFinderResult | null>(null);
  const [verifier, setVerifier] = useState<EmailVerifierResult | null>(null);
  const [patches, setPatches] = useState<Record<string, Partial<Contact>>>({});
  const [aiAvailable, setAiAvailable] = useState(false);
  const [useAi, setUseAi] = useState(true);
  const [country, setCountry] = useState(DEFAULT_COUNTRY);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiResult, setAiResult] = useState<AiSearchResponse | null>(null);
  const [aiError, setAiError] = useState("");

  const refreshCredits = useCallback(async () => {
    try {
      const body = await apiGet<AccountStatus>("/api/account");
      const remaining = body.hunter?.credits_remaining ?? body.hunter?.searches_remaining;
      setCredits(typeof remaining === "number" ? Math.floor(remaining) : null);
      setAiAvailable(Boolean(body.ai?.configured));
    } catch {
      // compteur masqué si Hunter ne répond pas
    }
  }, []);

  useEffect(() => {
    void refreshCredits();
  }, [refreshCredits]);

  const copyValue = useCallback(async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
      window.setTimeout(() => setCopied(""), 1600);
    } catch {
      setCopied("");
    }
  }, []);

  const patchContact = useCallback((id: string, patch: Partial<Contact>) => {
    setPatches((current) => ({ ...current, [id]: { ...current[id], ...patch } }));
  }, []);

  function resetOutputs() {
    setError("");
    setResult(null);
    setFinder(null);
    setVerifier(null);
    setPatches({});
    setAiResult(null);
    setAiError("");
  }

  async function runAiSearch(base: ContactSearchResponse) {
    setAiLoading(true);
    setAiError("");
    try {
      const params = new URLSearchParams({
        company: base.company.name ?? base.company.legal_name ?? base.query,
        department: base.department,
        country,
      });
      if (base.company.domain) params.set("domain", base.company.domain);
      if (base.company.pattern && base.company.pattern_source !== "common") params.set("pattern", base.company.pattern);
      const body = await apiGet<{ data: AiSearchResponse }>(`/api/ai-search?${params}`);
      setAiResult(body.data);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "La recherche IA a échoué.");
    } finally {
      setAiLoading(false);
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    resetOutputs();
    setLoading(true);

    try {
      if (mode === "recruiters") {
        const q = query.trim();
        if (!q) throw new Error("Entre une entreprise ou son site.");
        const params = new URLSearchParams({ q, department });
        if (deep) params.set("deep", "1");
        const withAi = useAi && aiAvailable;
        let base: ContactSearchResponse;
        try {
          base = await apiGet<ContactSearchResponse>(`/api/search?${params}`);
        } catch (err) {
          if (!withAi) throw err;
          base = emptyResult(q, department);
          base.notes.push(err instanceof Error ? err.message : "Les bases de données n’ont rien trouvé.");
        }
        setResult(base);
        if (withAi) void runAiSearch(base);
      }

      if (mode === "finder") {
        const params = new URLSearchParams();
        if (linkedin.trim()) {
          params.set("linkedin", linkedin.trim());
        } else {
          if (!firstName.trim() || !lastName.trim() || !company.trim()) {
            throw new Error("Indique le prénom, le nom et l'entreprise, ou colle un lien LinkedIn.");
          }
        }
        if (firstName.trim()) params.set("first_name", firstName.trim());
        if (lastName.trim()) params.set("last_name", lastName.trim());
        if (company.trim()) params.set("company", company.trim());
        const body = await apiGet<{ data: EmailFinderResult }>(`/api/email-finder?${params}`);
        setFinder(body.data);
      }

      if (mode === "verifier") {
        const email = emailToCheck.trim();
        if (!email.includes("@")) throw new Error("Entre un email complet.");
        const body = await apiGet<{ data: EmailVerifierResult }>(
          `/api/email-verifier?email=${encodeURIComponent(email)}`,
        );
        setVerifier(body.data);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur inconnue");
    } finally {
      setLoading(false);
      void refreshCredits();
    }
  }

  const contacts = useMemo(() => {
    const list = [...(result?.contacts ?? [])];
    const seen = new Set(list.map(personKey));
    for (const contact of aiResult?.contacts ?? []) {
      const key = personKey(contact);
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(contact);
    }
    return list.map((contact) => ({ ...contact, ...patches[contact.id] }));
  }, [result, aiResult, patches]);

  const genericEmails = useMemo(() => {
    const list = [...(result?.generic_emails ?? [])];
    const seen = new Set(list.map((item) => item.email));
    for (const item of aiResult?.generic_emails ?? []) if (!seen.has(item.email)) list.push(item);
    return list.sort((a, b) => Number(b.hr_related) - Number(a.hr_related));
  }, [result, aiResult]);

  const phones = useMemo(
    () => [...new Set([...(result?.company.phones ?? []), ...(aiResult?.phones ?? [])])].slice(0, 6),
    [result, aiResult],
  );

  const links = useMemo(() => {
    const list = [...(result?.links ?? [])];
    if (aiResult?.careers_url && !list.some((link) => link.url === aiResult.careers_url)) {
      list.unshift({ label: "Offres / carrières (trouvé par l’IA)", hint: "Page repérée par la recherche IA", url: aiResult.careers_url });
    }
    return list;
  }, [result, aiResult]);

  const finderContact = useMemo(() => {
    if (!finder) return null;
    const base = finderToContact(finder);
    return { ...base, ...patches[base.id] };
  }, [finder, patches]);

  const isHrSearch = result?.department === "hr";
  const sections = useMemo(() => {
    if (!isHrSearch) return [{ title: "Contacts", items: contacts, collapsed: false }];
    return [
      {
        title: "Recruteurs et RH",
        items: contacts.filter((c) => c.role === "recruiter" || c.role === "hr"),
        collapsed: false,
      },
      { title: "Décideurs et managers", items: contacts.filter((c) => c.role === "manager"), collapsed: false },
      { title: "Autres contacts", items: contacts.filter((c) => c.role === "other"), collapsed: true },
    ].filter((section) => section.items.length > 0);
  }, [contacts, isHrSearch]);

  const allEmails = useMemo(() => {
    const list = contacts.filter((c) => c.email && c.email_origin === "found").map((c) => c.email as string);
    for (const item of genericEmails) if (item.hr_related) list.push(item.email);
    return [...new Set(list)];
  }, [contacts, genericEmails]);

  function exportCsv() {
    if (!result) return;
    const rows: (string | number | null)[][] = [
      ["Nom", "Poste", "Rôle", "Email", "Email trouvé ou deviné", "Statut", "Téléphone", "LinkedIn", "Source"],
      ...contacts.map((c) => [
        c.full_name,
        c.position,
        c.role,
        c.email,
        c.email_origin === "guessed" ? "deviné" : c.email ? "trouvé" : "",
        c.verification_status,
        c.phone,
        c.linkedin_url,
        c.source,
      ]),
      ...genericEmails.map((g) => [
        "Adresse générique",
        "",
        g.hr_related ? "recrutement" : "générique",
        g.email,
        "trouvé",
        g.verification_status,
        "",
        "",
        g.source,
      ]),
      ...phones.map((phone) => ["Standard", "", "", "", "", "", phone, "", ""]),
    ];
    downloadCsv(`relio-${result.company.domain ?? "recherche"}.csv`, rows);
  }

  const activeMode = MODES.find((item) => item.id === mode) ?? MODES[0];
  const companyInfo = result?.company;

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
                {credits} {credits > 1 ? "crédits Hunter restants" : "crédit Hunter restant"}
              </p>
            )}
            <button
              type="button"
              onClick={async () => {
                await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
                window.location.href = "/login";
              }}
              className={smallButton}
            >
              Sortir
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-10 md:py-14">
        <p className="text-sm font-medium text-teal">Pour tes candidatures</p>
        <h1 className="font-display mt-3 max-w-2xl text-4xl leading-tight md:text-5xl">
          Trouve la bonne personne à qui écrire.
        </h1>
        <p className="mt-4 max-w-2xl text-base text-muted md:text-lg">
          Recruteurs, RH ou décideurs d’une entreprise : email, LinkedIn et téléphone quand ils existent, puis
          vérification de l’adresse avant d’envoyer.
        </p>

        <div className="mt-8 grid gap-3 md:grid-cols-3" role="tablist">
          {MODES.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={mode === item.id}
              onClick={() => {
                setMode(item.id);
                resetOutputs();
              }}
              className={`rounded-2xl border px-4 py-4 text-left transition ${
                mode === item.id ? "border-teal bg-paper shadow-sm" : "border-line bg-paper/60 hover:border-teal/40"
              }`}
            >
              <p className="font-semibold">{item.label}</p>
              <p className="mt-1 text-sm text-muted">{item.hint}</p>
            </button>
          ))}
        </div>

        <form onSubmit={onSubmit} className="mt-6 rounded-3xl border border-line bg-paper p-5 shadow-sm md:p-6">
          <p className="text-sm text-muted">{activeMode.hint}</p>

          {mode === "recruiters" && (
            <>
              <div className="mt-4 grid gap-4 md:grid-cols-[1fr_240px]">
                <label className="block">
                  <span className="mb-2 block text-sm font-medium">Entreprise ou site</span>
                  <input
                    type="text"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="ex. Capgemini ou capgemini.com"
                    maxLength={120}
                    className={input}
                  />
                </label>
                <label className="block">
                  <span className="mb-2 block text-sm font-medium">Qui chercher</span>
                  <select value={department} onChange={(event) => setDepartment(event.target.value)} className={input}>
                    {DEPARTMENTS.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="mt-4 flex cursor-pointer items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={deep}
                  onChange={(event) => setDeep(event.target.checked)}
                  className="mt-1 h-4 w-4 accent-teal"
                />
                <span>
                  <span className="font-medium">Recherche approfondie</span>
                  <span className="block text-muted">
                    Ajoute les décideurs, les adresses génériques (jobs@, rh@…) et le standard. Utilise 1 à 3 crédits
                    de plus.
                  </span>
                </span>
              </label>
              {aiAvailable && (
                <label className="mt-3 flex cursor-pointer items-start gap-3 text-sm">
                  <input
                    type="checkbox"
                    checked={useAi}
                    onChange={(event) => setUseAi(event.target.checked)}
                    className="mt-1 h-4 w-4 accent-teal"
                  />
                  <span>
                    <span className="font-medium">Recherche IA sur le web</span>
                    <span className="block text-muted">
                      L’IA fouille LinkedIn public, le site, les offres d’emploi et la presse pour trouver les bonnes
                      personnes, même quand les bases n’ont rien. Gratuit (Exa, Tavily, Groq), prend 10 à 30 s.
                    </span>
                  </span>
                </label>
              )}
              {aiAvailable && useAi && (
                <label className="mt-3 block max-w-xs pl-7 text-sm">
                  <span className="mb-2 block font-medium">Pays des contacts</span>
                  <select value={country} onChange={(event) => setCountry(event.target.value)} className={input}>
                    {COUNTRIES.map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}

          {mode === "finder" && (
            <>
              <div className="mt-4 grid gap-4 md:grid-cols-3">
                <label className="block">
                  <span className="mb-2 block text-sm font-medium">Prénom</span>
                  <input type="text" value={firstName} onChange={(e) => setFirstName(e.target.value)} placeholder="Marie" className={input} />
                </label>
                <label className="block">
                  <span className="mb-2 block text-sm font-medium">Nom</span>
                  <input type="text" value={lastName} onChange={(e) => setLastName(e.target.value)} placeholder="Martin" className={input} />
                </label>
                <label className="block">
                  <span className="mb-2 block text-sm font-medium">Entreprise ou site</span>
                  <input type="text" value={company} onChange={(e) => setCompany(e.target.value)} placeholder="capgemini.com" className={input} />
                </label>
              </div>
              <p className="my-3 text-center text-xs text-muted">ou</p>
              <label className="block">
                <span className="mb-2 block text-sm font-medium">Lien du profil LinkedIn</span>
                <input
                  type="url"
                  value={linkedin}
                  onChange={(e) => setLinkedin(e.target.value)}
                  placeholder="https://www.linkedin.com/in/marie-martin"
                  className={input}
                />
              </label>
            </>
          )}

          {mode === "verifier" && (
            <label className="mt-4 block">
              <span className="mb-2 block text-sm font-medium">Email à vérifier</span>
              <input
                type="email"
                value={emailToCheck}
                onChange={(event) => setEmailToCheck(event.target.value)}
                placeholder="marie.martin@capgemini.com"
                className={input}
              />
            </label>
          )}

          <button
            type="submit"
            disabled={loading}
            className="mt-5 w-full rounded-2xl bg-teal px-5 py-3 font-semibold text-white transition hover:bg-teal-dark disabled:cursor-wait disabled:opacity-70 md:w-auto"
          >
            {loading
              ? mode === "recruiters"
                ? "Recherche dans les bases, le site et l’annuaire…"
                : "Recherche en cours…"
              : "Lancer la recherche"}
          </button>
        </form>

        {error && (
          <p className="mt-6 rounded-2xl border border-coral/30 bg-coral-soft px-4 py-3 text-sm text-coral">{error}</p>
        )}

        {result && companyInfo && (
          <section className="mt-8 space-y-6">
            <div className="rounded-3xl border border-line bg-paper p-5 md:p-6">
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div className="min-w-0">
                  <p className="font-display text-2xl">{companyInfo.name || companyInfo.domain || "Entreprise"}</p>
                  <p className="mt-1 text-sm text-muted">
                    {companyInfo.website ? (
                      <a href={companyInfo.website} target="_blank" rel="noopener noreferrer" className="hover:underline">
                        {companyInfo.domain}
                      </a>
                    ) : (
                      "Site inconnu"
                    )}
                    {companyInfo.pattern
                      ? ` · format des emails : ${companyInfo.pattern}@${
                          companyInfo.pattern_source === "common"
                            ? " (supposé, le plus courant)"
                            : companyInfo.pattern_source === "deduced"
                              ? " (déduit des emails trouvés)"
                              : ""
                        }`
                      : ""}
                  </p>
                  {companyInfo.legal_name && (
                    <p className="mt-1 text-sm text-muted">
                      {companyInfo.registry_url ? (
                        <a href={companyInfo.registry_url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                          {companyInfo.legal_name} · SIREN {companyInfo.siren}
                        </a>
                      ) : (
                        companyInfo.legal_name
                      )}
                      {companyInfo.address ? ` · ${companyInfo.address}` : ""}
                    </p>
                  )}
                  {(companyInfo.industry || companyInfo.size || companyInfo.location) && (
                    <p className="mt-1 text-sm text-muted">
                      {[companyInfo.industry, companyInfo.size, companyInfo.location].filter(Boolean).join(" · ")}
                    </p>
                  )}
                  {companyInfo.description && (
                    <p className="mt-3 line-clamp-3 max-w-2xl text-sm">{companyInfo.description}</p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2 md:justify-end">
                  {companyInfo.linkedin_url && (
                    <a href={companyInfo.linkedin_url} target="_blank" rel="noopener noreferrer" className={smallButton}>
                      Page LinkedIn ↗
                    </a>
                  )}
                  {contacts.length > 0 && (
                    <button type="button" onClick={exportCsv} className={smallButton}>
                      Exporter (CSV)
                    </button>
                  )}
                  {allEmails.length > 0 && (
                    <button type="button" onClick={() => copyValue(allEmails.join(", "))} className={smallButton}>
                      {copied === allEmails.join(", ") ? "Copié" : `Copier ${allEmails.length} emails`}
                    </button>
                  )}
                </div>
              </div>

              {phones.length > 0 && (
                <div className="mt-4 rounded-2xl bg-teal-soft px-4 py-3">
                  <p className="text-xs font-semibold text-teal-dark">Standard de l’entreprise</p>
                  <ul className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
                    {phones.map((phone) => (
                      <li key={phone}>
                        <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className="font-semibold text-teal-dark hover:underline">
                          {phone}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <p className="mt-4 text-xs text-muted">
                {contacts.length} {contacts.length > 1 ? "personnes trouvées" : "personne trouvée"}
                {(() => {
                  const used = [...result.providers, ...(aiResult ? (["ia"] as const) : [])];
                  return used.length > 0 ? ` · sources : ${used.map((p) => PROVIDER_LABEL[p] ?? p).join(", ")}` : "";
                })()}
                {result.cached
                  ? " · résultat déjà en mémoire, aucun crédit utilisé"
                  : result.hunter_credits_used
                    ? ` · ${result.hunter_credits_used} crédit(s) Hunter utilisé(s)`
                    : ""}
              </p>
              {result.notes.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-coral">
                  {result.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              )}
            </div>

            {aiLoading && (
              <p className="flex items-center gap-3 rounded-2xl border border-teal/30 bg-teal-soft px-4 py-3 text-sm text-teal-dark">
                <span className="h-2 w-2 animate-pulse rounded-full bg-teal" aria-hidden />
                L’IA cherche sur le web (LinkedIn, site, offres, presse)… Les résultats s’ajoutent ici dès qu’ils
                arrivent.
              </p>
            )}
            {aiError && (
              <p className="rounded-2xl border border-coral/30 bg-coral-soft px-4 py-3 text-sm text-coral">
                Recherche IA : {aiError}
              </p>
            )}
            {aiResult && !aiLoading && (
              <p className="rounded-2xl border border-line bg-paper px-4 py-3 text-sm text-muted">
                Recherche IA ({aiResult.provider}) terminée : {aiResult.contacts.length}{" "}
                {aiResult.contacts.length > 1 ? "personnes trouvées" : "personne trouvée"} sur le web
                {aiResult.searches_used ? ` (${aiResult.searches_used} recherches)` : ""}. Chaque contact IA a un lien
                « Source » : l’IA peut se tromper, vérifie le profil avant d’écrire.
              </p>
            )}

            {genericEmails.length > 0 && (
              <div className="rounded-3xl border border-line bg-paper p-5">
                <p className="font-semibold">Adresses génériques</p>
                <p className="text-sm text-muted">
                  Celles en vert vont souvent directement au service recrutement.
                </p>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {genericEmails.map((item) => (
                    <li key={item.email}>
                      <button
                        type="button"
                        onClick={() => copyValue(item.email)}
                        className={`rounded-full px-3 py-1.5 text-sm transition ${
                          item.hr_related ? "bg-teal-soft font-medium text-teal-dark" : "bg-stone text-ink"
                        } hover:ring-2 hover:ring-teal/30`}
                        title="Copier"
                      >
                        {copied === item.email ? "Copié" : item.email}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {contacts.length === 0 && !aiLoading && (
              <p className="rounded-3xl border border-line bg-paper p-5 text-muted">
                Aucune personne trouvée par les bases de données. Essaie la recherche approfondie, ou les liens
                ci-dessous pour chercher à la main.
              </p>
            )}

            {sections.map((section) =>
              section.collapsed ? (
                <details key={section.title} className="group">
                  <summary className="cursor-pointer list-none font-display text-xl">
                    {section.title} <span className="text-sm font-normal text-muted">({section.items.length}) ▾</span>
                  </summary>
                  <ul className="mt-3 grid gap-3">
                    {section.items.map((contact) => (
                      <ContactCard
                        key={contact.id}
                        contact={contact}
                        pattern={companyInfo.pattern}
                        copied={copied}
                        onCopy={copyValue}
                        onPatch={patchContact}
                        onSpent={refreshCredits}
                      />
                    ))}
                  </ul>
                </details>
              ) : (
                <div key={section.title}>
                  <p className="font-display text-xl">
                    {section.title} <span className="text-sm font-normal text-muted">({section.items.length})</span>
                  </p>
                  <ul className="mt-3 grid gap-3">
                    {section.items.map((contact) => (
                      <ContactCard
                        key={contact.id}
                        contact={contact}
                        pattern={companyInfo.pattern}
                        copied={copied}
                        onCopy={copyValue}
                        onPatch={patchContact}
                        onSpent={refreshCredits}
                      />
                    ))}
                  </ul>
                </div>
              ),
            )}

            {links.length > 0 && (
              <div className="rounded-3xl border border-line bg-paper p-5">
                <p className="font-semibold">Creuser plus loin (gratuit)</p>
                <p className="text-sm text-muted">
                  Recherches prêtes à l’emploi pour trouver les personnes absentes des bases. Un nom trouvé ? Passe-le
                  dans « Une personne ».
                </p>
                <ul className="mt-3 grid gap-2 md:grid-cols-2">
                  {links.map((link) => (
                    <li key={link.url}>
                      <a
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block rounded-2xl border border-line px-4 py-3 transition hover:border-teal"
                      >
                        <span className="font-medium text-teal-dark">{link.label} ↗</span>
                        <span className="block text-xs text-muted">{link.hint}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        {finder && finderContact && (
          <section className="mt-8">
            {finder.email ? (
              <ul>
                <ContactCard
                  contact={finderContact}
                  pattern={null}
                  showRole={false}
                  copied={copied}
                  onCopy={copyValue}
                  onPatch={patchContact}
                  onSpent={refreshCredits}
                />
              </ul>
            ) : (
              <div className="rounded-3xl border border-line bg-paper p-5">
                <p className="text-muted">Aucun email trouvé pour cette personne.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {finder.linkedin_url && (
                    <a href={finder.linkedin_url} target="_blank" rel="noopener noreferrer" className={smallButton}>
                      Profil LinkedIn ↗
                    </a>
                  )}
                  {finder.profile_search_url && (
                    <a href={finder.profile_search_url} target="_blank" rel="noopener noreferrer" className={smallButton}>
                      Chercher son profil ↗
                    </a>
                  )}
                </div>
                <p className="mt-3 text-sm text-muted">
                  Astuce : cherche l’entreprise dans « Une entreprise » pour connaître le format de ses emails
                  (prenom.nom@…), puis vérifie l’adresse déduite dans « Vérifier ».
                </p>
              </div>
            )}
          </section>
        )}

        {verifier && (
          <section className="mt-8 rounded-3xl border border-line bg-paper p-5">
            <div className="flex flex-wrap items-center gap-3">
              <p className="font-display break-all text-2xl">{verifier.email}</p>
              <span className={`rounded-full px-3 py-1 text-xs ${statusTone(verifier.status)}`}>
                {statusLabel(verifier.status)}
              </span>
            </div>
            <p className="mt-2">{(verifier.status && VERDICT[verifier.status]) || "Résultat incertain."}</p>
            <p className="mt-1 text-sm text-muted">
              Score {verifier.score ?? "?"}
              {verifier.webmail ? " · messagerie personnelle" : ""}
              {verifier.disposable ? " · adresse jetable" : ""}
            </p>
          </section>
        )}
      </main>
    </div>
  );
}
