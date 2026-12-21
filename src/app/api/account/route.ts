import { NextResponse } from "next/server";
import { guardApi, jsonError } from "@/lib/api-guard";
import { getAccountStatus } from "@/lib/search";

export async function GET(request: Request) {
  const blocked = await guardApi(request);
  if (blocked) return blocked;

  try {
    const result = await getAccountStatus();
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Statut indisponible";
    return jsonError(message, 502);
  }
}
