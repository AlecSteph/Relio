import { AppError, QUOTA_PATTERN } from "./errors";
import { asRecord, firstString, sleep } from "./util";

const HUNTER_BASE = "https://api.hunter.io/v2";
const REQUEST_TIMEOUT_MS = 25_000;

export function isHunterConfigured() {
  return Boolean(process.env.HUNTER_API_KEY?.trim());
}

/** Nombre de contacts par appel. Le plan gratuit refuse plus de 10. */
export function hunterLimit() {
  const value = Number(process.env.HUNTER_LIMIT);
  return Number.isInteger(value) && value >= 1 && value <= 100 ? value : 10;
}

function getApiKey() {
  const key = process.env.HUNTER_API_KEY?.trim();
  if (!key) {
    console.error("[relio] HUNTER_API_KEY manquante");
    throw new AppError("Service mal configuré : la recherche n'est pas disponible.", 503, "config");
  }
  return key;
}

function hunterErrorDetails(body: unknown) {
  const errors = asRecord(body)?.errors;
  if (Array.isArray(errors)) {
    const first = asRecord(errors[0]);
    return firstString(first?.details, first?.id) ?? "";
  }
  return "";
}

function toHunterError(status: number, body: unknown) {
  const details = hunterErrorDetails(body);
  console.error(`[relio] Hunter ${status}: ${details}`);
  if (status === 451) {
    return new AppError(
      "Cette personne a demandé à ne plus être contactée. On ne peut pas traiter cet email.",
      451,
      "claimed",
    );
  }
  if (status === 429 || status === 402 || (status === 403 && QUOTA_PATTERN.test(details))) {
    return new AppError("Crédits Hunter épuisés pour cette période.", 429, "quota");
  }
  if (status === 401 || status === 403) {
    return new AppError("La clé Hunter est refusée. Vérifie la configuration.", 502, "config");
  }
  if (status === 400) {
    return new AppError("Hunter n'a pas compris la recherche. Vérifie le domaine saisi.", 400, "bad_input");
  }
  if (status === 404) {
    return new AppError("Aucune donnée trouvée.", 404, "not_found");
  }
  return new AppError("Hunter.io ne répond pas correctement. Réessaie plus tard.", 502, "upstream");
}

type HunterCall = { status: number; body: unknown; creditsUsed: number };

async function hunterGet(
  path: string,
  params: Record<string, string | undefined>,
  options: { allowStatuses?: number[] } = {},
): Promise<HunterCall> {
  const url = new URL(`${HUNTER_BASE}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value) url.searchParams.set(key, value);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      cache: "no-store",
      headers: { "X-API-KEY": getApiKey() },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error("[relio] Hunter injoignable", error);
    throw new AppError("Hunter.io ne répond pas. Réessaie dans un instant.", 504, "timeout");
  }

  const body = await response.json().catch(() => ({}));
  if (!response.ok && !(options.allowStatuses ?? []).includes(response.status)) {
    throw toHunterError(response.status, body);
  }
  const creditsUsed = Number(response.headers.get("x-credits-used")) || 0;
  return { status: response.status, body, creditsUsed };
}

/** Trouve le domaine d'une entreprise à partir de son nom. Gratuit chez Hunter. */
export async function hunterDomainFinder(company: string) {
  if (company.trim().length < 3) return null;
  try {
    const { body } = await hunterGet("/domain-finder", { company, limit: "1" });
    const list = asRecord(body)?.data;
    const first = Array.isArray(list) ? asRecord(list[0]) : null;
    const domain = firstString(first?.domain);
    if (!domain) return null;
    return { domain, name: firstString(first?.company_name) };
  } catch {
    return null;
  }
}

export async function hunterDomainSearch(params: {
  domain?: string | null;
  company?: string | null;
  department?: string;
  type?: "personal" | "generic";
  limit?: number;
}) {
  return hunterGet("/domain-search", {
    domain: params.domain ?? undefined,
    company: params.domain ? undefined : (params.company ?? undefined),
    department: params.department || undefined,
    type: params.type,
    limit: String(params.limit ?? hunterLimit()),
  });
}

/** Fiche entreprise (téléphone, LinkedIn, taille…). Environ 0,2 crédit. */
export async function hunterCompany(domain: string) {
  return hunterGet("/companies/find", { domain });
}

export async function hunterEmailFinder(params: {
  domain?: string;
  company?: string;
  first_name?: string;
  last_name?: string;
  full_name?: string;
  linkedin_handle?: string;
}) {
  return hunterGet("/email-finder", params);
}

/** Profil d'une personne à partir de son email (LinkedIn, téléphone). Environ 0,2 crédit. */
export async function hunterPeopleFind(email: string) {
  return hunterGet("/people/find", { email });
}

export async function hunterEmailVerifier(email: string) {
  // Chaque appel peut durer jusqu'à 20 s côté Hunter ; un 202 signifie « encore
  // en cours » et les relances ne coûtent pas de crédit supplémentaire.
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const { status, body } = await hunterGet("/email-verifier", { email }, { allowStatuses: [202, 222] });
    if (status === 200) return body;
    if (status === 222) {
      throw new AppError(
        "Le serveur mail de ce domaine ne répond pas. Réessaie plus tard.",
        503,
        "upstream",
      );
    }
    await sleep(2000);
  }
  throw new AppError("La vérification prend trop de temps. Réessaie dans une minute.", 504, "timeout");
}

export async function hunterAccount() {
  const { body } = await hunterGet("/account", {});
  return body;
}
