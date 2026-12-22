import { NextResponse } from "next/server";
import { errorResponse, guardApi, jsonError } from "@/lib/api-guard";
import { isEmail } from "@/lib/email";
import { verifyEmail } from "@/lib/search";

export const maxDuration = 60;

/** GET /api/email-verifier?email=marie.martin@capgemini.com */
export async function GET(request: Request) {
  const blocked = await guardApi(request);
  if (blocked) return blocked;

  const email = new URL(request.url).searchParams.get("email")?.trim() ?? "";
  if (!isEmail(email)) return jsonError("Entre un email complet.");

  try {
    return NextResponse.json({ data: await verifyEmail(email) });
  } catch (error) {
    return errorResponse(error, "Vérification impossible pour le moment.");
  }
}
