import { NextResponse } from "next/server";
import { aiSearch } from "@/lib/ai";
import { errorResponse, guardApi, jsonError } from "@/lib/api-guard";
import { getCached, setCached } from "@/lib/cache";
import { DEFAULT_COUNTRY, findCountry } from "@/lib/countries";
import { isDepartment } from "@/lib/search";
import type { AiSearchResponse } from "@/lib/types";
import { normalizeDomain } from "@/lib/util";

export const maxDuration = 180;

const PATTERN = /^(?:\{(?:first|last|f|l)\}|[._-])+$/;

/** GET /api/ai-search?company=Acme&domain=acme.fr&department=hr&country=FR&pattern={first}.{last} */
export async function GET(request: Request) {
  const blocked = await guardApi(request, "ai");
  if (blocked) return blocked;

  const { searchParams } = new URL(request.url);
  const company = searchParams.get("company")?.trim().slice(0, 120) ?? "";
  const domainRaw = searchParams.get("domain")?.trim() ?? "";
  const department = searchParams.get("department")?.trim().toLowerCase() || "hr";
  const patternRaw = searchParams.get("pattern")?.trim() ?? "";
  const countryCode = searchParams.get("country")?.trim() || DEFAULT_COUNTRY;

  if (company.length < 2) return jsonError("Entreprise manquante.");
  if (!isDepartment(department)) return jsonError("Service inconnu.");
  const country = findCountry(countryCode);
  if (!country) return jsonError("Pays inconnu.");
  const domain = domainRaw ? normalizeDomain(domainRaw) : null;
  const pattern = PATTERN.test(patternRaw) ? patternRaw : null;

  const cacheKey = `ai|${company.toLowerCase()}|${domain}|${department}|${country.code}`;
  const cached = getCached<AiSearchResponse>(cacheKey);
  if (cached) return NextResponse.json({ data: cached, cached: true });

  try {
    const data = await aiSearch({ company, domain, department, pattern, country: country.query ? country : null });
    setCached(cacheKey, data);
    return NextResponse.json({ data, cached: false });
  } catch (error) {
    return errorResponse(error, "La recherche IA a échoué.");
  }
}
