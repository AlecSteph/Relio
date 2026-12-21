import { NextResponse } from "next/server";
import { guardApi, jsonError } from "@/lib/api-guard";
import { HunterError } from "@/lib/hunter";
import { searchRecruiters } from "@/lib/search";

export async function GET(request: Request) {
  const blocked = await guardApi(request);
  if (blocked) return blocked;

  const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (!query) {
    return jsonError("Entreprise ou domaine requis", 400);
  }

  try {
    const result = await searchRecruiters(query);
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Recherche impossible";
    const status = error instanceof HunterError ? error.status : 502;
    return jsonError(message, status);
  }
}
