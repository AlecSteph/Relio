import { AppError, QUOTA_PATTERN } from "./errors";
import { asRecord, firstString, sleep } from "./util";

/**
 * Client Snov.io limité aux endpoints v2 documentés sur https://snov.io/api.
 * Chaque recherche est une tâche asynchrone : on la démarre, puis on interroge
 * son résultat jusqu'à ce que le statut ne soit plus « in progress ».
 */

const SNOV_BASE = "https://api.snov.io";
const REQUEST_TIMEOUT_MS = 20_000;
const POLL_BUDGET_MS = 20_000;

/** Intitulés envoyés au filtre positions[] (10 au maximum). */
const DEPARTMENT_POSITIONS: Record<string, string[]> = {
  hr: [
    "Talent Acquisition",
    "Recruiter",
    "Recruteur",
    "Chargé de recrutement",
    "Human Resources",
    "Ressources Humaines",
    "HR Manager",
    "DRH",
    "HR Business Partner",
    "People",
  ],
  executive: ["CEO", "Founder", "Fondateur", "Directeur Général", "Président", "Managing Director", "COO", "Gérant"],
  management: ["Manager", "Head of", "Directeur", "Director", "Responsable"],
  sales: ["Sales", "Business Developer", "Account Executive", "Account Manager", "Commercial"],
  marketing: ["Marketing", "Growth", "Brand", "Communication"],
  communication: ["Communication", "PR", "Relations presse"],
  it: ["CTO", "Engineering Manager", "Developer", "Software Engineer", "IT"],
  finance: ["CFO", "Finance", "Contrôleur de gestion", "Comptable", "Accountant"],
  operations: ["Operations", "Opérations", "Supply Chain", "Logistique"],
  support: ["Customer Success", "Support", "Service client"],
};

type TokenCache = { token: string; expiresAt: number };
let tokenCache: TokenCache | null = null;

export function isSnovConfigured() {
  return Boolean(process.env.SNOV_CLIENT_ID?.trim() && process.env.SNOV_CLIENT_SECRET?.trim());
}

function snovMessage(body: unknown) {
  const record = asRecord(body);
  if (!record) return "";
  const errors = record.errors;
  if (typeof errors === "string") return errors;
  if (Array.isArray(errors)) {
    const first = errors[0];
    if (typeof first === "string") return first;
    const item = asRecord(first);
    return firstString(item?.message, item?.details, item?.title) ?? "";
  }
  const item = asRecord(errors);
  return firstString(item?.title, item?.message, record.message, record.error, record.status) ?? "";
}

function toSnovError(status: number, body: unknown) {
  const message = snovMessage(body);
  console.error(`[relio] Snov ${status}: ${message}`);
  if (status === 402 || status === 429 || QUOTA_PATTERN.test(message)) {
    return new AppError("Crédits Snov.io épuisés pour cette période.", 429, "quota");
  }
  if (status === 401 || status === 403) {
    return new AppError("La clé Snov.io est refusée. Vérifie la configuration.", 502, "config");
  }
  return new AppError("Snov.io ne répond pas correctement. Réessaie plus tard.", 502, "upstream");
}

async function rawFetch(url: string, init: RequestInit) {
  try {
    return await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    console.error("[relio] Snov injoignable", error);
    throw new AppError("Snov.io ne répond pas. Réessaie dans un instant.", 504, "timeout");
  }
}

async function getAccessToken() {
  if (tokenCache && Date.now() < tokenCache.expiresAt) return tokenCache.token;

  const clientId = process.env.SNOV_CLIENT_ID?.trim();
  const clientSecret = process.env.SNOV_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    console.error("[relio] SNOV_CLIENT_ID / SNOV_CLIENT_SECRET manquants");
    throw new AppError("Service mal configuré : Snov.io n'est pas disponible.", 503, "config");
  }

  const response = await rawFetch(`${SNOV_BASE}/v1/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
    }),
  });
  const body = await response.json().catch(() => ({}));
  const token = firstString(asRecord(body)?.access_token);
  if (!response.ok || !token) throw toSnovError(response.status || 502, body);

  const expiresIn = Number(asRecord(body)?.expires_in) || 3600;
  tokenCache = { token, expiresAt: Date.now() + Math.max(expiresIn - 60, 60) * 1000 };
  return token;
}

function snovUrl(pathOrUrl: string) {
  // On ne suit que des liens vers l'API Snov elle-même.
  if (pathOrUrl.startsWith(`${SNOV_BASE}/`)) return pathOrUrl;
  if (pathOrUrl.startsWith("/")) return `${SNOV_BASE}${pathOrUrl}`;
  throw new AppError("Réponse Snov.io inattendue.", 502, "upstream");
}

async function snovCall(
  method: "GET" | "POST",
  pathOrUrl: string,
  payload?: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const token = await getAccessToken();
  const url = snovUrl(pathOrUrl);
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };

  let response = await rawFetch(url, {
    method,
    headers: payload ? { ...headers, "Content-Type": "application/json" } : headers,
    body: payload ? JSON.stringify(payload) : undefined,
  });

  // Certains endpoints Snov n'acceptent que le format formulaire (positions[]=…).
  if (payload && (response.status === 400 || response.status === 415 || response.status === 422)) {
    const form = new URLSearchParams();
    for (const [key, value] of Object.entries(payload)) {
      if (Array.isArray(value)) {
        for (const item of value) form.append(`${key}[]`, String(item));
      } else if (value !== undefined && value !== null && typeof value !== "object") {
        form.set(key, String(value));
      }
    }
    response = await rawFetch(url, {
      method,
      headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
    });
  }

  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw toSnovError(response.status, body);
  return body;
}

function taskStatus(body: Record<string, unknown>) {
  return String(body.status ?? asRecord(body.meta)?.status ?? "").toLowerCase();
}

function isPending(status: string) {
  return /progress|pending|processing|started|queued/.test(status);
}

function taskHash(body: Record<string, unknown>) {
  return firstString(
    asRecord(body.meta)?.task_hash,
    asRecord(body.data)?.task_hash,
    body.task_hash,
  );
}

/** Démarre une tâche Snov et attend son résultat. */
async function runTask(
  startPath: string,
  payload: Record<string, unknown>,
  resultPath: (hash: string) => string,
) {
  const started = await snovCall("POST", startPath, payload);
  const hash = taskHash(started);
  if (!hash) return started;

  const link = firstString(asRecord(started.links)?.result);
  const pollUrl = link?.startsWith(`${SNOV_BASE}/`) ? link : resultPath(hash);
  const deadline = Date.now() + POLL_BUDGET_MS;
  let delay = 800;

  while (Date.now() < deadline) {
    await sleep(delay);
    delay = Math.min(delay + 400, 2000);
    const body = await snovCall("GET", pollUrl);
    const status = taskStatus(body);
    if (status.includes("not_enough_credits")) {
      throw new AppError("Crédits Snov.io épuisés pour cette période.", 429, "quota");
    }
    if (!isPending(status)) return body;
  }
  throw new AppError("Snov.io met trop de temps à répondre. Réessaie dans un instant.", 504, "timeout");
}

function dataList(body: Record<string, unknown>): Record<string, unknown>[] {
  const data = body.data;
  const list = Array.isArray(data) ? data : Array.isArray(asRecord(data)?.prospects) ? (asRecord(data)?.prospects as unknown[]) : [];
  return list.map(asRecord).filter((item): item is Record<string, unknown> => item !== null);
}

const SAFE_HASH = /^[A-Za-z0-9_-]{6,200}$/;

function hashFromStartLink(link: string | null) {
  if (!link) return null;
  const last = link.split("?")[0]?.split("/").filter(Boolean).pop() ?? null;
  return last && SAFE_HASH.test(last) ? last : null;
}

export function isValidSnovHash(hash: string) {
  return SAFE_HASH.test(hash);
}

export type SnovProspect = {
  first_name: string | null;
  last_name: string | null;
  position: string | null;
  source_page: string | null;
  email_hash: string | null;
};

/** Profils (sans email) d'un domaine, filtrés par intitulé de poste. 1 crédit. */
export async function snovProspects(domain: string, department: string): Promise<SnovProspect[]> {
  const positions = DEPARTMENT_POSITIONS[department];
  const payload: Record<string, unknown> = { domain, page: 1 };
  if (positions) payload.positions = positions.slice(0, 10);

  const body = await runTask(
    `/v2/domain-search/prospects/start?domain=${encodeURIComponent(domain)}`,
    payload,
    (hash) => `/v2/domain-search/prospects/result/${encodeURIComponent(hash)}`,
  );

  return dataList(body).map((item) => ({
    first_name: firstString(item.first_name),
    last_name: firstString(item.last_name),
    position: firstString(item.position),
    source_page: firstString(item.source_page),
    email_hash: hashFromStartLink(firstString(item.search_emails_start)),
  }));
}

/** Emails d'un profil trouvé par snovProspects. 1 crédit si un email est trouvé. */
export async function snovProspectEmails(hash: string) {
  if (!isValidSnovHash(hash)) throw new AppError("Identifiant de profil invalide.", 400, "bad_input");
  const body = await runTask(
    `/v2/domain-search/prospects/search-emails/start/${encodeURIComponent(hash)}`,
    {},
    (task) => `/v2/domain-search/prospects/search-emails/result/${encodeURIComponent(task)}`,
  );
  const data = asRecord(body.data);
  const emails = Array.isArray(data?.emails) ? data.emails : [];
  return emails
    .map(asRecord)
    .filter((item): item is Record<string, unknown> => item !== null)
    .flatMap((item) => {
      const email = firstString(item.email);
      return email ? [{ email, status: firstString(item.smtp_status) }] : [];
    });
}

/** Adresses génériques (jobs@, rh@, contact@…). 1 crédit. */
export async function snovGenericContacts(domain: string) {
  const body = await runTask(
    `/v2/domain-search/generic-contacts/start?domain=${encodeURIComponent(domain)}`,
    { domain },
    (hash) => `/v2/domain-search/generic-contacts/result/${encodeURIComponent(hash)}`,
  );
  return dataList(body).flatMap((item) => {
    const email = firstString(item.email);
    return email ? [email] : [];
  });
}

/** Fiche entreprise, dont le standard (hq_phone). 1 crédit, rien si vide. */
export async function snovCompanyInfo(domain: string) {
  const body = await runTask(
    `/v2/domain-search/start?domain=${encodeURIComponent(domain)}`,
    { domain },
    (hash) => `/v2/domain-search/result/${encodeURIComponent(hash)}`,
  );
  const data = asRecord(body.data) ?? {};
  return {
    name: firstString(data.company_name),
    phone: firstString(data.hq_phone),
    industry: firstString(data.industry),
    size: firstString(data.size),
    city: firstString(data.city),
    website: firstString(data.website),
  };
}

/** Domaine d'une entreprise à partir de son nom. 1 crédit si trouvé. */
export async function snovDomainByName(name: string) {
  const body = await runTask(
    "/v2/company-domain-by-name/start",
    { names: [name] },
    (hash) => `/v2/company-domain-by-name/result?task_hash=${encodeURIComponent(hash)}`,
  );
  const first = dataList(body)[0];
  return firstString(asRecord(first?.result)?.domain);
}

/** Email d'une personne (prénom + nom + domaine). 1 crédit si trouvé. */
export async function snovEmailByName(firstName: string, lastName: string, domain: string) {
  const body = await runTask(
    "/v2/emails-by-domain-by-name/start",
    { rows: [{ first_name: firstName, last_name: lastName, domain }] },
    (hash) => `/v2/emails-by-domain-by-name/result?task_hash=${encodeURIComponent(hash)}`,
  );
  const first = dataList(body)[0];
  const results = Array.isArray(first?.result) ? first.result : [];
  const best = results
    .map(asRecord)
    .find((item) => item && firstString(item.email) && item.smtp_status !== "not_valid");
  if (!best) return null;
  return { email: firstString(best.email) as string, status: firstString(best.smtp_status) };
}
