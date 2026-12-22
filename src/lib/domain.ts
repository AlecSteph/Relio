import { safeFetchText } from "./safe-fetch";
import { asRecord, firstString, normalizeDomain, slugName } from "./util";

/**
 * Trouve le site officiel d'une entreprise sans clé payante :
 * 1. Wikidata (propriété P856 « site officiel ») pour les entreprises connues ;
 * 2. sinon nom.fr puis nom.com, gardés seulement si la page d'accueil cite le nom.
 */

const WIKIDATA = "https://www.wikidata.org/w/api.php";

async function wikidata(params: Record<string, string>) {
  const url = `${WIKIDATA}?${new URLSearchParams({ ...params, format: "json" })}`;
  const response = await fetch(url, {
    headers: { "User-Agent": "RelioBot/1.0 (recherche de contacts professionnels)" },
    signal: AbortSignal.timeout(6000),
    cache: "no-store",
  });
  if (!response.ok) return null;
  return asRecord(await response.json());
}

function officialSites(entity: Record<string, unknown> | null) {
  const claims = asRecord(entity?.claims)?.P856;
  const list: unknown[] = Array.isArray(claims) ? claims : [];
  return list
    .map(asRecord)
    .filter((claim): claim is Record<string, unknown> => claim !== null && claim.rank !== "deprecated")
    .sort((a, b) => Number(b.rank === "preferred") - Number(a.rank === "preferred"))
    .map((claim) => firstString(asRecord(asRecord(claim.mainsnak)?.datavalue)?.value))
    .filter((value): value is string => Boolean(value));
}

async function fromWikidata(name: string, key: string) {
  const search = await wikidata({
    action: "wbsearchentities",
    search: name,
    language: "fr",
    uselang: "fr",
    type: "item",
    limit: "7",
  });
  const results = Array.isArray(search?.search) ? search.search.map(asRecord) : [];
  const ids = results
    .filter((item) => {
      const label = slugName(firstString(item?.label) ?? "");
      const matched = slugName(firstString(asRecord(item?.match)?.text) ?? "");
      return label === key || matched === key || (label.startsWith(key) && label.length <= key.length + 6);
    })
    .map((item) => firstString(item?.id))
    .filter((id): id is string => Boolean(id && /^Q\d+$/.test(id)))
    .slice(0, 5);
  if (!ids.length) return null;

  const entities = asRecord((await wikidata({ action: "wbgetentities", ids: ids.join("|"), props: "claims" }))?.entities);
  for (const id of ids) {
    for (const site of officialSites(asRecord(entities?.[id]))) {
      const domain = normalizeDomain(site);
      if (domain) return domain;
    }
  }
  return null;
}

async function fromGuess(name: string, key: string) {
  if (!/^[a-z0-9-]{2,40}$/.test(key)) return null;
  const words = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  for (const tld of ["fr", "com"]) {
    const page = await safeFetchText(`https://www.${key}.${tld}/`, 6000).catch(() => null);
    if (!page || page.status >= 400) continue;
    const text = page.body
      .slice(0, 200_000)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    if (!text.includes(words)) continue;
    return normalizeDomain(page.url);
  }
  return null;
}

export async function findCompanyDomain(name: string): Promise<string | null> {
  const key = slugName(name);
  if (key.length < 2) return null;
  try {
    const found = await fromWikidata(name, key);
    if (found) return found;
  } catch (error) {
    console.error("[relio] Wikidata", error);
  }
  return fromGuess(name, key);
}
