import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Récupère une page web publique en refusant toute adresse interne
 * (localhost, réseau privé, métadonnées cloud…), y compris après redirection.
 * Limite : une résolution DNS qui change entre la vérification et la
 * connexion (DNS rebinding) n'est pas couverte.
 */

const USER_AGENT = "Mozilla/5.0 (compatible; RelioBot/1.0; recherche de contacts recrutement)";
const MAX_BYTES = 1_500_000;
const MAX_REDIRECTS = 3;

function ipv4ToNumber(ip: string) {
  return ip.split(".").reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

function inRange(ip: string, cidr: string) {
  const [base, bits] = cidr.split("/");
  const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0;
  return (ipv4ToNumber(ip) & mask) === (ipv4ToNumber(base) & mask);
}

const BLOCKED_V4 = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "224.0.0.0/4",
  "240.0.0.0/4",
];

export function isPublicIp(ip: string) {
  if (isIP(ip) === 4) return !BLOCKED_V4.some((cidr) => inRange(ip, cidr));
  if (isIP(ip) === 6) {
    const value = ip.toLowerCase();
    if (value === "::" || value === "::1") return false;
    const mapped = value.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPublicIp(mapped[1]);
    return !/^(fc|fd|fe8|fe9|fea|feb|ff)/.test(value);
  }
  return false;
}

async function assertPublicHost(hostname: string) {
  if (!hostname || hostname === "localhost" || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    throw new Error("Hôte refusé");
  }
  const literal = hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(literal) ? [{ address: literal }] : await lookup(hostname, { all: true });
  if (addresses.length === 0 || !addresses.every((item) => isPublicIp(item.address))) {
    throw new Error("Hôte refusé");
  }
}

export type FetchedPage = { url: string; status: number; contentType: string; body: string };

export async function safeFetchText(rawUrl: string, timeoutMs = 8000): Promise<FetchedPage | null> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.port && url.port !== "80" && url.port !== "443") return null;
    try {
      await assertPublicHost(url.hostname);
    } catch {
      return null;
    }

    let response: Response;
    try {
      response = await fetch(url, {
        redirect: "manual",
        cache: "no-store",
        headers: { "User-Agent": USER_AGENT, Accept: "text/html,text/plain;q=0.9,*/*;q=0.5", "Accept-Language": "fr,en;q=0.8" },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      return null;
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) return null;
      url = new URL(location, url);
      continue;
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (!/text\/html|text\/plain|application\/xhtml/i.test(contentType) && !url.pathname.endsWith("robots.txt")) {
      return { url: url.toString(), status: response.status, contentType, body: "" };
    }

    const reader = response.body?.getReader();
    if (!reader) return { url: url.toString(), status: response.status, contentType, body: "" };
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (size < MAX_BYTES) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        chunks.push(value);
        size += value.byteLength;
      }
    } catch {
      // page partielle : on garde ce qui a été lu
    } finally {
      void reader.cancel().catch(() => undefined);
    }
    const body = new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks));
    return { url: url.toString(), status: response.status, contentType, body };
  }
  return null;
}
