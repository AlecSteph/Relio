import { NextResponse } from "next/server";
import { getSessionCookieName, isValidSessionToken, readCookie } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { clientIp, isRateLimited } from "@/lib/rate-limit";

const WINDOW_MS = 10 * 60 * 1000;

const LIMITS = {
  search: 30, // recherches qui consomment des crédits
  ai: 10, // recherche IA : la plus coûteuse
  account: 120, // simple lecture du compteur de crédits
} as const;

export async function guardApi(request: Request, scope: keyof typeof LIMITS = "search") {
  const token = readCookie(request.headers.get("cookie"), getSessionCookieName());
  if (!(await isValidSessionToken(token))) {
    return NextResponse.json(
      { error: "Connecte-toi pour utiliser ce service.", code: "unauthenticated" },
      { status: 401 },
    );
  }

  if (isRateLimited(scope, clientIp(request), LIMITS[scope], WINDOW_MS)) {
    return NextResponse.json(
      { error: "Trop de recherches. Réessaie dans quelques minutes." },
      { status: 429 },
    );
  }

  return null;
}

export function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

/** Les détails techniques restent dans les logs serveur, jamais dans la réponse. */
export function errorResponse(error: unknown, fallback = "Recherche impossible pour le moment.") {
  if (error instanceof AppError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  console.error("[relio]", error);
  return NextResponse.json({ error: fallback }, { status: 502 });
}
