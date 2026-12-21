import { NextResponse } from "next/server";
import { guardApi, jsonError } from "@/lib/api-guard";
import { HunterError } from "@/lib/hunter";
import { findEmailByName } from "@/lib/search";

export async function GET(request: Request) {
  const blocked = await guardApi(request);
  if (blocked) return blocked;

  const { searchParams } = new URL(request.url);
  const domain = searchParams.get("domain")?.trim() ?? "";
  const company = searchParams.get("company")?.trim() ?? "";
  const firstName = searchParams.get("first_name")?.trim() ?? "";
  const lastName = searchParams.get("last_name")?.trim() ?? "";
  const fullName = searchParams.get("full_name")?.trim() ?? "";

  if (!domain && !company) {
    return jsonError("Entreprise ou domaine requis", 400);
  }
  if (!fullName && (!firstName || !lastName)) {
    return jsonError("Indique le prénom et le nom du recruteur", 400);
  }

  try {
    const result = await findEmailByName({
      domain,
      company,
      first_name: firstName,
      last_name: lastName,
      full_name: fullName,
    });
    return NextResponse.json({ source: "hunter", data: result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Recherche impossible";
    const status = error instanceof HunterError ? error.status : 502;
    return jsonError(message, status);
  }
}
