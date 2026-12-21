import { NextResponse } from "next/server";
import {
  getSessionCookieName,
  isValidSessionToken,
  readCookie,
} from "@/lib/auth";

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_REQUESTS = 30;

function clientIp(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return request.headers.get("x-real-ip")?.trim() || "local";
}

export async function guardApi(request: Request) {
  const token = readCookie(
    request.headers.get("cookie"),
    getSessionCookieName(),
  );
  if (!(await isValidSessionToken(token))) {
    return NextResponse.json(
      { error: "Connecte-toi pour utiliser ce service." },
      { status: 401 },
    );
  }

  const ip = clientIp(request);
  const now = Date.now();
  const current = buckets.get(ip);

  if (!current || now > current.resetAt) {
    buckets.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return null;
  }

  current.count += 1;
  if (current.count > MAX_REQUESTS) {
    return NextResponse.json(
      { error: "Trop de recherches. Réessaie dans quelques minutes." },
      { status: 429 },
    );
  }

  return null;
}

export function jsonError(message: string, status = 502) {
  return NextResponse.json({ error: message }, { status });
}
