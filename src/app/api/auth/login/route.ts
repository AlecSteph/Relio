import { NextResponse } from "next/server";
import {
  createSessionToken,
  getSessionCookieName,
  isAuthConfigured,
  sessionCookieOptions,
  verifyAccessCode,
} from "@/lib/auth";
import { clientIp, isRateLimited } from "@/lib/rate-limit";

const WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 8;

export async function POST(request: Request) {
  if (!isAuthConfigured()) {
    return NextResponse.json({ error: "Authentification non configurée." }, { status: 503 });
  }

  if (isRateLimited("login", clientIp(request), MAX_ATTEMPTS, WINDOW_MS)) {
    return NextResponse.json(
      { error: "Trop de tentatives. Réessaie dans quelques minutes." },
      { status: 429 },
    );
  }

  const body = (await request.json().catch(() => ({}))) as { code?: unknown };
  const code = typeof body.code === "string" ? body.code.slice(0, 256) : "";

  if (!(await verifyAccessCode(code))) {
    return NextResponse.json({ error: "Clé d'accès incorrecte." }, { status: 401 });
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(getSessionCookieName(), await createSessionToken(), sessionCookieOptions());
  return response;
}
