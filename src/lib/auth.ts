const COOKIE_NAME = "relio_session";
const SESSION_DAYS = 7;

function getAccessCode() {
  return process.env.SITE_ACCESS_CODE?.trim() ?? "";
}

function getAuthSecret() {
  return process.env.AUTH_SECRET?.trim() ?? "";
}

export function isAuthConfigured() {
  return Boolean(getAccessCode() && getAuthSecret());
}

export function getSessionCookieName() {
  return COOKIE_NAME;
}

function bytesToHex(bytes: ArrayBuffer) {
  return [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function hmac(value: string, secret: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return bytesToHex(signature);
}

function safeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return diff === 0;
}

export function verifyAccessCode(candidate: string) {
  const expected = getAccessCode();
  if (!expected) return false;
  return safeEqual(candidate.trim(), expected);
}

export async function createSessionToken() {
  const secret = getAuthSecret();
  if (!secret) {
    throw new Error("AUTH_SECRET manquant");
  }
  const expiresAt = Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000;
  const payload = `v1.${expiresAt}`;
  const signature = await hmac(payload, secret);
  return `${payload}.${signature}`;
}

export async function isValidSessionToken(token: string | undefined | null) {
  if (!token || !isAuthConfigured()) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const expiresAt = Number(parts[1]);
  if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) return false;
  const payload = `${parts[0]}.${parts[1]}`;
  const expected = await hmac(payload, getAuthSecret());
  return safeEqual(parts[2], expected);
}

export function readCookie(header: string | null, name: string) {
  if (!header) return null;
  const parts = header.split(";");
  for (const part of parts) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  };
}
