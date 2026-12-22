import { NextResponse } from "next/server";
import { errorResponse, guardApi, jsonError } from "@/lib/api-guard";
import { isEmail } from "@/lib/email";
import { enrichEmail } from "@/lib/search";

export const maxDuration = 30;

/** GET /api/enrich?email=… — LinkedIn, téléphone et poste (Hunter, ~0,2 crédit). */
export async function GET(request: Request) {
  const blocked = await guardApi(request);
  if (blocked) return blocked;

  const email = new URL(request.url).searchParams.get("email")?.trim() ?? "";
  if (!isEmail(email)) return jsonError("Email invalide.");

  try {
    return NextResponse.json({ data: await enrichEmail(email) });
  } catch (error) {
    return errorResponse(error, "Profil indisponible pour le moment.");
  }
}
