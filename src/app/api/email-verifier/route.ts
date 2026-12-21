import { NextResponse } from "next/server";
import { guardApi, jsonError } from "@/lib/api-guard";
import { HunterError } from "@/lib/hunter";
import { verifyEmail } from "@/lib/search";

export async function GET(request: Request) {
  const blocked = await guardApi(request);
  if (blocked) return blocked;

  const email = new URL(request.url).searchParams.get("email")?.trim() ?? "";
  if (!email || !email.includes("@")) {
    return jsonError("Email requis", 400);
  }

  try {
    const result = await verifyEmail(email);
    return NextResponse.json({ source: "hunter", data: result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Vérification impossible";
    const status = error instanceof HunterError ? error.status : 502;
    return jsonError(message, status);
  }
}
