import { NextResponse } from "next/server";
import { errorResponse, guardApi, jsonError } from "@/lib/api-guard";
import { isDepartment, searchContacts } from "@/lib/search";

export const maxDuration = 90;

/** GET /api/search?q=capgemini.com&department=hr&deep=1 */
export async function GET(request: Request) {
  const blocked = await guardApi(request);
  if (blocked) return blocked;

  const { searchParams } = new URL(request.url);
  const query = searchParams.get("q")?.trim() ?? "";
  const department = searchParams.get("department")?.trim().toLowerCase() || "hr";
  const deep = searchParams.get("deep") === "1";

  if (!query) return jsonError("Entre une entreprise ou son site.");
  if (query.length > 120) return jsonError("Recherche trop longue.");
  if (!isDepartment(department)) return jsonError("Service inconnu.");

  try {
    return NextResponse.json(await searchContacts(query, department, deep));
  } catch (error) {
    return errorResponse(error);
  }
}
