import { NextResponse } from "next/server";
import {
  createSessionToken,
  getSessionCookieName,
  isAuthConfigured,
  sessionCookieOptions,
  verifyAccessCode,
} from "@/lib/auth";

type Bucket = { count: number; resetAt: number };

const attempts = new Map<string, Bucket>();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 8;

function clientIp(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return request.headers.get("x-real-ip")?.trim() || "local";
}

function tooManyAttempts(ip: string) {
  const now = Date.now();
  const current = attempts.get(ip);
  if (!current || now > current.resetAt) {
    attempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  current.count += 1;
  return current.count > MAX_ATTEMPTS;
}

export async function POST(request: Request) {
  if (!isAuthConfigured()) {
    return NextResponse.json(
      { error: "Authentification non configurée." },
      { status: 503 },
    );
  }

  if (tooManyAttempts(clientIp(request))) {
    return NextResponse.json(
      { error: "Trop de tentatives. Réessaie dans quelques minutes." },
      { status: 429 },
    );
  }

  const body = (await request.json().catch(() => ({}))) as { code?: string };
  const code = typeof body.code === "string" ? body.code : "";

  if (!verifyAccessCode(code)) {
    return NextResponse.json(
      { error: "Clé d'accès incorrecte." },
      { status: 401 },
    );
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(
    getSessionCookieName(),
    await createSessionToken(),
    sessionCookieOptions(),
  );
  return response;
}
