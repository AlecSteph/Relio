import { NextResponse } from "next/server";
import { errorResponse, guardApi, jsonError } from "@/lib/api-guard";
import { prospectEmails } from "@/lib/search";
import { isValidSnovHash } from "@/lib/snov";

export const maxDuration = 60;

/** GET /api/prospect-email?hash=… — email d'un profil trouvé par Snov (1 crédit si trouvé). */
export async function GET(request: Request) {
  const blocked = await guardApi(request);
  if (blocked) return blocked;

  const hash = new URL(request.url).searchParams.get("hash")?.trim() ?? "";
  if (!isValidSnovHash(hash)) return jsonError("Identifiant de profil invalide.");

  try {
    return NextResponse.json({ data: await prospectEmails(hash) });
  } catch (error) {
    return errorResponse(error);
  }
}
