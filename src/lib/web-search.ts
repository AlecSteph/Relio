import { asRecord, firstString } from "./util";

/**
 * Moteurs de recherche web gratuits (avec quota) : Exa (exa.ai) et Tavily
 * (tavily.com). Ils renvoient des pages et leurs extraits ; l'IA lit ensuite ces
 * extraits pour en tirer les personnes, et l'on vérifie chaque nom dans sa page.
 */

export type WebResult = { url: string; title: string; text: string; engine: "exa" | "tavily" };
/** country : nom de pays attendu par Tavily (ex. "france"), pour favoriser ses résultats. */
export type WebQuery = { query: string; domains?: string[]; country?: string | null };

const TIMEOUT_MS = 15_000;
const MAX_TEXT = 1200;

function exaKey() {
  return process.env.EXA_API_KEY?.trim() || null;
}

function tavilyKey() {
  return process.env.TAVILY_API_KEY?.trim() || null;
}

export function isWebSearchConfigured() {
  return Boolean(exaKey() || tavilyKey());
}

export function webSearchEngines() {
  return [exaKey() ? "Exa" : null, tavilyKey() ? "Tavily" : null].filter((name): name is string => Boolean(name));
}

async function post(url: string, headers: Record<string, string>, body: unknown) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw Object.assign(new Error(`HTTP ${response.status}: ${detail.slice(0, 200)}`), { status: response.status });
  }
  return asRecord(await response.json());
}

function clean(text: string) {
  return text.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
}

async function exaSearch(key: string, item: WebQuery): Promise<WebResult[]> {
  const body = await post(
    "https://api.exa.ai/search",
    { "x-api-key": key },
    {
      query: item.query,
      type: "auto",
      numResults: 8,
      ...(item.domains?.length ? { includeDomains: item.domains } : {}),
      contents: { text: { maxCharacters: MAX_TEXT } },
    },
  );
  const results = Array.isArray(body?.results) ? body.results.map(asRecord) : [];
  return results.flatMap((result) => {
    const url = firstString(result?.url);
    if (!url || !/^https?:\/\//i.test(url)) return [];
    const highlights = Array.isArray(result?.highlights) ? result.highlights.filter((h) => typeof h === "string") : [];
    return [
      {
        url,
        title: clean(firstString(result?.title) ?? ""),
        text: clean(firstString(result?.text) ?? highlights.join(" ")),
        engine: "exa" as const,
      },
    ];
  });
}

async function tavilySearch(key: string, item: WebQuery): Promise<WebResult[]> {
  const request = (country: string | null | undefined) =>
    post(
      "https://api.tavily.com/search",
      { Authorization: `Bearer ${key}` },
      {
        query: item.query,
        search_depth: "basic",
        topic: "general",
        max_results: 8,
        ...(item.domains?.length ? { include_domains: item.domains } : {}),
        ...(country ? { country } : {}),
        include_answer: false,
        include_raw_content: false,
      },
    );
  let body: Record<string, unknown> | null;
  try {
    body = await request(item.country);
  } catch (error) {
    // Pays refusé par Tavily : on refait la recherche sans lui.
    const status = (error as { status?: number }).status;
    if (!item.country || (status !== 400 && status !== 422)) throw error;
    body = await request(null);
  }
  const results = Array.isArray(body?.results) ? body.results.map(asRecord) : [];
  return results.flatMap((result) => {
    const url = firstString(result?.url);
    if (!url || !/^https?:\/\//i.test(url)) return [];
    return [
      {
        url,
        title: clean(firstString(result?.title) ?? ""),
        text: clean(firstString(result?.content) ?? ""),
        engine: "tavily" as const,
      },
    ];
  });
}

export function urlKey(url: string) {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname.replace(/^(www|[a-z]{2})\.(?=[^.]+\.[^.]+)/, "")}${parsed.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

/**
 * Lance toutes les requêtes sur chaque moteur configuré, en parallèle.
 * Un moteur en panne ou sans quota est ignoré ; renvoie les pages uniques.
 */
export async function webSearch(queries: WebQuery[]): Promise<{ results: WebResult[]; searches: number; engines: string[] }> {
  const exa = exaKey();
  const tavily = tavilyKey();
  const tasks: Promise<WebResult[]>[] = [];
  for (const item of queries) {
    if (exa) tasks.push(exaSearch(exa, item));
    if (tavily) tasks.push(tavilySearch(tavily, item));
  }

  const settled = await Promise.allSettled(tasks);
  const seen = new Map<string, WebResult>();
  const engines = new Set<string>();
  let searches = 0;
  for (const outcome of settled) {
    if (outcome.status === "rejected") {
      console.error("[relio] Recherche web", outcome.reason instanceof Error ? outcome.reason.message : outcome.reason);
      continue;
    }
    searches += 1;
    for (const result of outcome.value) {
      engines.add(result.engine === "exa" ? "Exa" : "Tavily");
      const key = urlKey(result.url);
      const previous = seen.get(key);
      if (!previous || result.text.length > previous.text.length) seen.set(key, result);
    }
  }
  return { results: [...seen.values()], searches, engines: [...engines] };
}
