import { capitalizeName, makeContact } from "./contacts";
import type { Contact } from "./types";
import { asRecord, firstString, slugName } from "./util";

/**
 * API publique « Recherche d'entreprises » (data.gouv.fr) : gratuite, sans clé.
 * Donne le nom officiel, le SIREN, l'adresse, l'effectif et les dirigeants
 * déclarés (INSEE / INPI). Entreprises françaises uniquement.
 */

const REGISTRY_URL = "https://recherche-entreprises.api.gouv.fr/search";

const HEADCOUNT: Record<string, string> = {
  "00": "0 salarié",
  "01": "1 à 2 salariés",
  "02": "3 à 5 salariés",
  "03": "6 à 9 salariés",
  "11": "10 à 19 salariés",
  "12": "20 à 49 salariés",
  "21": "50 à 99 salariés",
  "22": "100 à 199 salariés",
  "31": "200 à 249 salariés",
  "32": "250 à 499 salariés",
  "41": "500 à 999 salariés",
  "42": "1 000 à 1 999 salariés",
  "51": "2 000 à 4 999 salariés",
  "52": "5 000 à 9 999 salariés",
  "53": "10 000 salariés et plus",
};

/** Dirigeants opérationnels utiles pour une candidature (pas les administrateurs ni les commissaires aux comptes). */
const USEFUL_ROLE = /pr[ée]sident|directeur g[ée]n[ée]ral|g[ée]rant|directeur|dirigeant/i;
const IGNORED_ROLE = /administrateur|commissaire|membre|conseil de surveillance|censeur|liquidateur/i;

export type RegistryInfo = {
  legal_name: string;
  siren: string;
  address: string | null;
  headcount: string | null;
  registry_url: string;
  contacts: Contact[];
};

function similarity(query: string, name: string) {
  const a = slugName(query);
  const b = slugName(name);
  if (!a || !b) return 0;
  if (a === b) return 3;
  if (b.startsWith(a) || a.startsWith(b)) return 2;
  if (b.includes(a) || a.includes(b)) return 1;
  return 0;
}

const CATEGORY_WEIGHT: Record<string, number> = { GE: 3, ETI: 2, PME: 1 };

/** Noms d'une entrée : raison sociale, sigle, noms commerciaux entre parenthèses, enseignes. */
function namesOf(item: Record<string, unknown>) {
  const siege = asRecord(item.siege);
  const complete = firstString(item.nom_complet) ?? "";
  const bracketed = [...complete.matchAll(/\(([^)]+)\)/g)].map((match) => match[1]);
  const signs = Array.isArray(siege?.liste_enseignes) ? siege.liste_enseignes : [];
  return [complete.replace(/\([^)]*\)/g, ""), item.nom_raison_sociale, item.sigle, siege?.nom_commercial, ...bracketed, ...signs]
    .map((value) => firstString(value))
    .filter((value): value is string => Boolean(value));
}

/** Contrôle de Luhn : un SIREN valide le respecte. */
export function isValidSiren(value: string) {
  if (!/^\d{9}$/.test(value)) return false;
  let sum = 0;
  for (let index = 0; index < 9; index += 1) {
    let digit = Number(value[8 - index]);
    if (index % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

/**
 * Recherche par SIREN (exact, lu dans les mentions légales du site) ou par nom.
 * Par nom, si plusieurs homonymes se valent, on ne choisit pas : mieux vaut
 * aucun résultat que les dirigeants d'une autre société.
 */
export async function searchRegistry(
  query: string,
  company: string | null,
  siren: string | null = null,
): Promise<RegistryInfo | null> {
  const bySiren = siren && isValidSiren(siren) ? siren : null;
  const q = bySiren ?? query.trim();
  if (q.length < 3) return null;

  const url = new URL(REGISTRY_URL);
  url.searchParams.set("q", q);
  url.searchParams.set("per_page", "10");
  url.searchParams.set("etat_administratif", "A");

  let body: unknown;
  try {
    const response = await fetch(url, {
      cache: "no-store",
      headers: { Accept: "application/json", "User-Agent": "Relio/1.0 (recherche de contacts recrutement)" },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    body = await response.json();
  } catch {
    return null;
  }

  const results = asRecord(body)?.results;
  if (!Array.isArray(results) || results.length === 0) return null;

  const items = results.map(asRecord).filter((item): item is Record<string, unknown> => item !== null);
  let best: Record<string, unknown> | undefined;

  if (bySiren) {
    best = items.find((item) => item.siren === bySiren);
  } else {
    const ranked = items
      .map((item) => {
        const headcount = firstString(asRecord(item.siege)?.tranche_effectif_salarie, item.tranche_effectif_salarie);
        return {
          item,
          score: Math.max(0, ...namesOf(item).map((name) => similarity(q, name))),
          category: CATEGORY_WEIGHT[firstString(item.categorie_entreprise) ?? ""] ?? 0,
          size: Number(headcount) || 0,
        };
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || b.category - a.category || b.size - a.size);

    const [first, second] = ranked;
    const clearWinner =
      first &&
      (!second ||
        first.score > second.score ||
        first.category > second.category ||
        (first.size >= 21 && first.size > second.size));
    best = clearWinner ? first.item : undefined;
  }
  if (!best) return null;

  const foundSiren = firstString(best.siren);
  const legalName = firstString(best.nom_complet, best.nom_raison_sociale);
  if (!foundSiren || !legalName) return null;

  const siege = asRecord(best.siege);
  const headcountCode = firstString(siege?.tranche_effectif_salarie, best.tranche_effectif_salarie);
  const isLarge = firstString(best.categorie_entreprise) === "GE";
  const dirigeants = Array.isArray(best.dirigeants) ? best.dirigeants : [];

  const contacts: Contact[] = [];
  for (const raw of dirigeants) {
    const person = asRecord(raw);
    if (!person || person.type_dirigeant !== "personne physique") continue;
    const role = firstString(person.qualite) ?? "";
    if (IGNORED_ROLE.test(role) || !USEFUL_ROLE.test(role)) continue;
    const firstName = firstString(person.prenoms)?.split(/[\s,]+/)[0];
    const lastName = firstString(person.nom);
    if (!firstName || !lastName || /protege/i.test(lastName)) continue;
    contacts.push(
      makeContact({
        first_name: capitalizeName(firstName),
        last_name: capitalizeName(lastName),
        position: role,
        role: "manager",
        decision_maker: true,
        source: "annuaire",
        source_url: `https://annuaire-entreprises.data.gouv.fr/dirigeants/${foundSiren}`,
        company: company ?? legalName,
      }),
    );
    // Dans un grand groupe, les dirigeants légaux sont rarement le bon contact.
    if (contacts.length >= (isLarge ? 2 : 6)) break;
  }

  return {
    legal_name: legalName,
    siren: foundSiren,
    address: firstString(siege?.adresse),
    headcount: headcountCode ? (HEADCOUNT[headcountCode] ?? null) : null,
    registry_url: `https://annuaire-entreprises.data.gouv.fr/entreprise/${foundSiren}`,
    contacts,
  };
}
