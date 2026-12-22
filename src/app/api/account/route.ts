import { NextResponse } from "next/server";
import { errorResponse, guardApi } from "@/lib/api-guard";
import { getAccountStatus } from "@/lib/search";

export async function GET(request: Request) {
  const blocked = await guardApi(request, "account");
  if (blocked) return blocked;

  try {
    return NextResponse.json(await getAccountStatus());
  } catch (error) {
    return errorResponse(error, "Statut indisponible.");
  }
}
