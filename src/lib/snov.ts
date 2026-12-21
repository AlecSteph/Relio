import type { ProspectEmail, SearchResult } from "./types";

const SNOV_BASE = "https://api.snov.io";

const DEPARTMENT_POSITIONS: Record<string, string[]> = {
  hr: ["HR", "Human Resources", "Recruiter", "Talent Acquisition", "People"],
  executive: ["CEO", "CTO", "CFO", "COO", "Founder", "Director", "President"],
  sales: ["Sales", "Account Executive", "Business Development", "Account Manager"],
  marketing: ["Marketing", "Growth", "Brand", "Content"],
  it: ["IT", "Engineer", "Developer", "Software", "CTO"],
  finance: ["Finance", "Accountant", "Controller", "CFO"],
  support: ["Support", "Customer Success", "Customer Service"],
};

type TokenCache = { token: string; expiresAt: number };

let tokenCache: TokenCache | null = null;

export function isSnovConfigured() {
  return Boolean(
    process.env.SNOV_CLIENT_ID?.trim() && process.env.SNOV_CLIENT_SECRET?.trim(),
  );
}

function looksLikeDomain(value: string) {
  return value.includes(".") && !value.includes(" ");
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function snovErrorMessage(body: unknown, fallback: string) {
  if (!body || typeof body !== "object") return fallback;
  const record = body as Record<string, unknown>;
  const errors = record.errors;
  if (Array.isArray(errors) && errors[0]) {
    const first = errors[0];
    if (typeof first === "string") return first;
    if (first && typeof first === "object") {
      const item = first as Record<string, unknown>;
      if (typeof item.message === "string") return item.message;
      if (typeof item.details === "string") return item.details;
      if (typeof item.title === "string") return item.title;
    }
  }
  if (errors && typeof errors === "object" && !Array.isArray(errors)) {
    const item = errors as Record<string, unknown>;
    if (typeof item.title === "string") return item.title;
    if (typeof item.message === "string") return item.message;
  }
  if (typeof record.message === "string") return record.message;
  if (typeof record.error === "string") return record.error;
  return fallback;
}

export function isQuotaOrPlanError(message: string) {
  return /limit|billing|credit|quota|forfait|permission|plan/i.test(message);
}

function frenchSnovError(message: string) {
  if (isQuotaOrPlanError(message)) {
    return "Crédits Snov.io épuisés pour cette période. Attends le renouvellement, ou envoie une clé Apollo.io pour continuer.";
  }
  return message;
}

async function getAccessToken() {
  if (tokenCache && Date.now() < tokenCache.expiresAt) {
    return tokenCache.token;
  }

  const clientId = process.env.SNOV_CLIENT_ID?.trim();
  const clientSecret = process.env.SNOV_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error("SNOV_CLIENT_ID / SNOV_CLIENT_SECRET manquants dans .env.local");
  }

  const response = await fetch(`${SNOV_BASE}/v1/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
    }),
    cache: "no-store",
  });

  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body?.access_token) {
    throw new Error(snovErrorMessage(body, "Impossible de se connecter à Snov.io"));
  }

  const expiresIn = Number(body.expires_in) || 3600;
  tokenCache = {
    token: body.access_token as string,
    expiresAt: Date.now() + (expiresIn - 60) * 1000,
  };
  return tokenCache.token;
}

async function snovFetch(path: string, init: RequestInit = {}) {
  const token = await getAccessToken();
  const response = await fetch(`${SNOV_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.headers ?? {}),
    },
    cache: "no-store",
  });
  const body = await response.json().catch(() => ({}));
  return { response, body };
}

async function snovPostJson(path: string, payload: Record<string, unknown>) {
  let { response, body } = await snovFetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (response.status === 400 || response.status === 404 || response.status === 415) {
    const form = new URLSearchParams();
    for (const [key, value] of Object.entries(payload)) {
      if (Array.isArray(value)) {
        for (const item of value) form.append(`${key}[]`, String(item));
      } else if (value != null && typeof value !== "object") {
        form.set(key, String(value));
      }
    }
    ({ response, body } = await snovFetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
    }));
  }

  if (!response.ok) {
    throw new Error(frenchSnovError(snovErrorMessage(body, "Erreur Snov.io")));
  }

  return body as Record<string, unknown>;
}

async function snovPostForm(path: string, payload: Record<string, string | number>) {
  const token = await getAccessToken();
  const form = new URLSearchParams();
  form.set("access_token", token);
  for (const [key, value] of Object.entries(payload)) {
    form.set(key, String(value));
  }
  const { response, body } = await snovFetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
  });
  if (!response.ok) {
    throw new Error(frenchSnovError(snovErrorMessage(body, "Erreur Snov.io")));
  }
  return body as Record<string, unknown>;
}

async function snovGet(path: string) {
  const { response, body } = await snovFetch(path);
  if (!response.ok) {
    throw new Error(frenchSnovError(snovErrorMessage(body, "Erreur Snov.io")));
  }
  return body as Record<string, unknown>;
}

function extractHash(body: Record<string, unknown>) {
  const meta = asRecord(body.meta);
  const links = asRecord(body.links);
  const fromLink = firstString(links?.result);
  const fromUrl = fromLink?.includes("/result/")
    ? fromLink.split("/result/").pop()
    : null;
  return firstString(body.task_hash, body.hash, body.taskHash, meta?.task_hash, fromUrl);
}

function extractResultPath(body: Record<string, unknown>, fallbackPath: string, hash: string) {
  const links = asRecord(body.links);
  const result = firstString(links?.result);
  if (result?.startsWith("https://api.snov.io")) {
    return result.replace("https://api.snov.io", "");
  }
  return `${fallbackPath}/${encodeURIComponent(hash)}`;
}

function isPending(body: Record<string, unknown>) {
  const meta = asRecord(body.meta);
  const status = String(body.status ?? meta?.status ?? "").toLowerCase();
  return (
    status === "in_progress" ||
    status === "pending" ||
    status === "processing" ||
    status === "started"
  );
}

async function pollResult(path: string) {
  for (let attempt = 0; attempt < 20; attempt++) {
    await sleep(attempt === 0 ? 800 : 1500);
    let body: Record<string, unknown>;
    try {
      body = await snovGet(path);
    } catch (error) {
      if (error instanceof Error && isQuotaOrPlanError(error.message)) throw error;
      continue;
    }
    if (collectEmails(body, "").length > 0) return body;
    if (isPending(body)) continue;
    const data = body.data;
    if (Array.isArray(data) && data.length === 0 && attempt < 12) continue;
    return body;
  }

  throw new Error("Snov.io met trop de temps à répondre");
}

async function startAndWait(startPath: string, resultPath: string, payload: Record<string, unknown>) {
  const domain = typeof payload.domain === "string" ? payload.domain : "";
  const pathWithDomain =
    domain && !startPath.includes("?")
      ? `${startPath}?domain=${encodeURIComponent(domain)}`
      : startPath;
  const started = await snovPostJson(pathWithDomain, payload);
  const hash = extractHash(started);
  if (hash) {
    return pollResult(extractResultPath(started, resultPath, hash));
  }
  return started;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function firstString(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function pickEmailValue(item: Record<string, unknown>) {
  if (typeof item.email === "string") return item.email;
  if (typeof item.value === "string") return item.value;
  const emails = item.emails;
  if (Array.isArray(emails) && emails[0]) {
    if (typeof emails[0] === "string") return emails[0];
    const first = asRecord(emails[0]);
    if (first) return firstString(first.email, first.value);
  }
  return null;
}

function toProspect(item: unknown, department: string): ProspectEmail | null {
  if (typeof item === "string" && item.includes("@")) {
    return {
      value: item,
      type: null,
      confidence: 0,
      first_name: null,
      last_name: null,
      position: null,
      department: department || null,
      phone_number: null,
    };
  }
  const record = asRecord(item);
  if (!record) return null;
  const value = pickEmailValue(record);
  if (!value) return null;

  const confidenceRaw = record.confidence ?? record.score;
  const confidence =
    typeof confidenceRaw === "number" ? confidenceRaw : Number(confidenceRaw) || 0;

  return {
    value,
    type: firstString(record.type) ?? "personal",
    confidence,
    first_name: firstString(record.first_name, record.firstName),
    last_name: firstString(record.last_name, record.lastName),
    position: firstString(record.position, record.title, record.job),
    department: firstString(record.department) ?? (department || null),
    phone_number: firstString(
      record.phone_number,
      record.phone,
      record.phoneNumber,
    ),
  };
}

function collectEmails(body: Record<string, unknown>, department: string) {
  const buckets: unknown[] = [];
  const data = asRecord(body.data) ?? body;
  for (const key of ["emails", "prospects", "items", "result", "rows"]) {
    const list = (data as Record<string, unknown>)[key] ?? body[key];
    if (Array.isArray(list)) buckets.push(...list);
  }
  if (Array.isArray(body.data)) buckets.push(...body.data);

  const seen = new Set<string>();
  const emails: ProspectEmail[] = [];
  for (const item of buckets) {
    const prospect = toProspect(item, department);
    if (!prospect || seen.has(prospect.value.toLowerCase())) continue;
    seen.add(prospect.value.toLowerCase());
    emails.push(prospect);
  }
  return emails.slice(0, 10);
}

async function resolveDomain(query: string) {
  const trimmed = query.trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  if (looksLikeDomain(trimmed)) {
    return { domain: trimmed, organization: "" };
  }
  if (trimmed.includes(" ")) {
    throw new Error(
      "Entre le site de l’entreprise (ex. thalesgroup.com), pas seulement le nom.",
    );
  }
  return { domain: `${trimmed.toLowerCase()}.com`, organization: trimmed };
}

async function searchProspects(domain: string, department: string) {
  const payload: Record<string, unknown> = { domain };
  const positions = DEPARTMENT_POSITIONS[department];
  if (positions) payload.positions = positions;

  return startAndWait(
    "/v2/domain-search/prospects/start",
    "/v2/domain-search/prospects/result",
    payload,
  );
}

async function searchDomainEmails(domain: string) {
  try {
    const v1 = await snovPostForm("/v1/get-domain-emails-with-info", {
      domain,
      type: "all",
      limit: 10,
    });
    if (collectEmails(v1, "").length > 0) return v1;
  } catch {
    // v2 ci-dessous
  }

  try {
    const sync = await snovPostJson("/v2/domain-emails-with-info/", {
      domain,
      type: "all",
      limit: 10,
      lastId: 0,
    });
    if (collectEmails(sync, "").length > 0) return sync;
  } catch {
    // API async ci-dessous
  }

  return startAndWait(
    "/v2/domain-search/domain-emails/start",
    "/v2/domain-search/domain-emails/result",
    { domain, type: "all", limit: 10 },
  );
}

export async function snovSearch(query: string, department = ""): Promise<SearchResult> {
  const { domain, organization } = await resolveDomain(query);

  let raw: Record<string, unknown> = {};
  let emails: ProspectEmail[] = [];

  try {
    raw = await searchDomainEmails(domain);
    emails = collectEmails(raw, department);
  } catch (error) {
    if (error instanceof Error && isQuotaOrPlanError(error.message)) throw error;
    emails = [];
  }

  if (emails.length === 0) {
    try {
      const prospects = await searchProspects(domain, department);
      const fromProspects = collectEmails(prospects, department);
      if (fromProspects.length > 0) {
        raw = prospects;
        emails = fromProspects;
      }
    } catch (error) {
      if (emails.length === 0 && error instanceof Error && isQuotaOrPlanError(error.message)) {
        throw error;
      }
    }
  }

  const companyData = asRecord(raw.data) ?? raw;

  return {
    organization:
      firstString(
        companyData.companyName,
        companyData.company_name,
        companyData.name,
        companyData.company,
        organization,
      ) ?? undefined,
    domain: firstString(companyData.domain, domain) ?? domain,
    pattern: firstString(companyData.pattern, companyData.emailPattern) ?? undefined,
    company_phones: [
      ...new Set(
        [firstString(companyData.phone, companyData.phone_number)].filter(
          (value): value is string => Boolean(value),
        ),
      ),
    ],
    emails,
  };
}
