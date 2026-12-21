const HUNTER_BASE = "https://api.hunter.io/v2";

export class HunterError extends Error {
  status: number;

  constructor(message: string, status = 502) {
    super(message);
    this.name = "HunterError";
    this.status = status;
  }
}

export function isHunterConfigured() {
  return Boolean(process.env.HUNTER_API_KEY?.trim());
}

function getApiKey() {
  const key = process.env.HUNTER_API_KEY?.trim();
  if (!key) {
    throw new HunterError("HUNTER_API_KEY manquante dans .env.local", 500);
  }
  return key;
}

function hunterErrorMessage(body: unknown, fallback: string) {
  if (!body || typeof body !== "object") return fallback;
  const record = body as Record<string, unknown>;
  const errors = record.errors;
  if (Array.isArray(errors) && errors[0] && typeof errors[0] === "object") {
    const first = errors[0] as Record<string, unknown>;
    if (typeof first.details === "string") return first.details;
    if (typeof first.id === "string") return first.id;
  }
  return fallback;
}

async function hunterGet(
  path: string,
  params: Record<string, string>,
  options: { allowStatuses?: number[] } = {},
) {
  const url = new URL(`${HUNTER_BASE}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value) url.searchParams.set(key, value);
  }

  const response = await fetch(url.toString(), {
    cache: "no-store",
    headers: { "X-API-KEY": getApiKey() },
  });
  const body = await response.json().catch(() => ({}));
  const allowed = options.allowStatuses ?? [];

  if (!response.ok && !allowed.includes(response.status)) {
    if (response.status === 451) {
      throw new HunterError(
        "Cette personne a demandé à ne plus être contactée. On ne peut pas traiter cet email.",
        451,
      );
    }
    throw new HunterError(
      hunterErrorMessage(body, "Erreur Hunter.io"),
      response.status >= 400 && response.status < 600 ? response.status : 502,
    );
  }

  return { status: response.status, body };
}

function looksLikeDomain(value: string) {
  return value.includes(".") && !value.includes(" ");
}

export async function domainSearch(
  query: string,
  department = "",
  extra: Record<string, string> = {},
) {
  const params: Record<string, string> = { limit: "10", ...extra };

  if (looksLikeDomain(query)) {
    params.domain = query;
  } else {
    params.company = query;
  }

  if (department) {
    params.department = department;
  }

  const { body } = await hunterGet("/domain-search", params);
  return body;
}

export async function companyFind(domain: string) {
  const { body } = await hunterGet("/companies/find", { domain });
  return body;
}

export async function emailFinder(params: {
  domain?: string;
  company?: string;
  first_name?: string;
  last_name?: string;
  full_name?: string;
}) {
  const { body } = await hunterGet("/email-finder", {
    domain: params.domain ?? "",
    company: params.company ?? "",
    first_name: params.first_name ?? "",
    last_name: params.last_name ?? "",
    full_name: params.full_name ?? "",
  });
  return body;
}

export async function emailVerifier(email: string) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { status, body } = await hunterGet(
      "/email-verifier",
      { email },
      { allowStatuses: [202] },
    );
    if (status !== 202) return body;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new HunterError("La vérification Hunter prend trop de temps", 504);
}

export async function accountInfo() {
  const { body } = await hunterGet("/account", {});
  return body;
}
