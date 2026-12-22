/**
 * Pays proposés pour la recherche IA. `query` est ajouté aux recherches web,
 * `tavily` est le nom attendu par le paramètre country de Tavily.
 */
export type Country = { code: string; label: string; query: string; tavily: string | null };

export const COUNTRIES: Country[] = [
  { code: "FR", label: "France", query: "France", tavily: "france" },
  { code: "BE", label: "Belgique", query: "Belgique", tavily: "belgium" },
  { code: "CH", label: "Suisse", query: "Suisse", tavily: "switzerland" },
  { code: "LU", label: "Luxembourg", query: "Luxembourg", tavily: "luxembourg" },
  { code: "CA", label: "Canada", query: "Canada", tavily: "canada" },
  { code: "MA", label: "Maroc", query: "Maroc", tavily: "morocco" },
  { code: "TN", label: "Tunisie", query: "Tunisie", tavily: "tunisia" },
  { code: "SN", label: "Sénégal", query: "Sénégal", tavily: "senegal" },
  { code: "CI", label: "Côte d’Ivoire", query: "Côte d'Ivoire", tavily: null },
  { code: "CM", label: "Cameroun", query: "Cameroun", tavily: "cameroon" },
  { code: "GB", label: "Royaume-Uni", query: "United Kingdom", tavily: "united kingdom" },
  { code: "DE", label: "Allemagne", query: "Germany", tavily: "germany" },
  { code: "ES", label: "Espagne", query: "Spain", tavily: "spain" },
  { code: "IT", label: "Italie", query: "Italy", tavily: "italy" },
  { code: "NL", label: "Pays-Bas", query: "Netherlands", tavily: "netherlands" },
  { code: "US", label: "États-Unis", query: "United States", tavily: "united states" },
  { code: "WORLD", label: "Monde entier", query: "", tavily: null },
];

export const DEFAULT_COUNTRY = "FR";

export function findCountry(code: string | null | undefined): Country | null {
  const value = code?.trim().toUpperCase();
  return COUNTRIES.find((country) => country.code === value) ?? null;
}
