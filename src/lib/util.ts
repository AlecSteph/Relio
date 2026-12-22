export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

export function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

export function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const DOMAIN_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * Transforme "https://www.Capgemini.com/fr/carrieres" en "capgemini.com".
 * Renvoie null si l'entrée ne ressemble pas à un domaine.
 */
export function normalizeDomain(input: string): string | null {
  let value = input.trim().toLowerCase();
  if (!value || /\s/.test(value)) return null;
  value = value.replace(/^[a-z]+:\/\//, "");
  value = value.replace(/^[^@/]*@/, ""); // "marie@capgemini.com" -> domaine
  value = value.split(/[/?#:]/)[0] ?? "";
  value = value.replace(/^www\d?\./, "").replace(/\.$/, "");
  return DOMAIN_PATTERN.test(value) ? value : null;
}

/** Entrée utilisateur -> domaine si possible, sinon nom d'entreprise. */
export function parseCompanyInput(input: string): { domain: string | null; name: string | null } {
  const trimmed = input.trim().replace(/\s+/g, " ").slice(0, 120);
  const domain = normalizeDomain(trimmed);
  if (domain) return { domain, name: null };
  return { domain: null, name: trimmed || null };
}

/** "Jérôme D'Arc-Martin" -> "jerome" / "darc-martin" pour fabriquer un email. */
export function slugName(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’\s]+/g, "")
    .replace(/[^a-z0-9-]/g, "");
}
