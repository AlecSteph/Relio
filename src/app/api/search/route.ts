import { NextResponse } from "next/server";
import { guardApi, jsonError } from "@/lib/api-guard";
import { searchEmails } from "@/lib/search";

export async function GET(request: Request) {
  const blocked = await guardApi(request);
  if (blocked) return blocked;

  const { searchParams } = new URL(request.url);
  const query = searchParams.get("q")?.trim() ?? "";
  const department = searchParams.get("department")?.trim().toLowerCase() ?? "";

  if (!query) {
    return jsonError("Entreprise ou domaine requis", 400);
  }

  try {
    const result = await searchEmails(query, department);
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Recherche impossible";
    const status = error instanceof Error && "status" in error && typeof error.status === "number"
      ? error.status
      : 502;
    return jsonError(message, status);
  }
}
