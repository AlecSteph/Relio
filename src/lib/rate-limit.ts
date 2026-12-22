type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
const MAX_KEYS = 5000;

/**
 * IP du client. Sur Vercel, ces en-têtes sont réécrits par la plateforme et
 * ne peuvent pas être falsifiés. Ailleurs, on prend la dernière entrée de
 * x-forwarded-for (celle ajoutée par ton proxy), pas la première.
 */
export function clientIp(request: Request) {
  const headers = request.headers;
  const trusted = headers.get("x-vercel-forwarded-for") ?? headers.get("x-real-ip");
  if (trusted) return trusted.split(",")[0]?.trim() || "unknown";
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const parts = forwarded.split(",").map((part) => part.trim()).filter(Boolean);
    return parts[parts.length - 1] ?? "unknown";
  }
  return "local";
}

function sweep(now: number) {
  if (buckets.size < MAX_KEYS) return;
  for (const [key, bucket] of buckets) {
    if (now > bucket.resetAt) buckets.delete(key);
  }
  // Toujours plein : on vide les plus anciennes entrées.
  while (buckets.size >= MAX_KEYS) {
    const oldest = buckets.keys().next().value;
    if (oldest === undefined) break;
    buckets.delete(oldest);
  }
}

/**
 * Limiteur en mémoire. Il protège une instance ; en serverless chaque instance
 * a son propre compteur. Pour une limite stricte, brancher Upstash Redis.
 * Renvoie true si la requête doit être refusée.
 */
export function isRateLimited(scope: string, key: string, max: number, windowMs: number) {
  const now = Date.now();
  sweep(now);
  const id = `${scope}:${key}`;
  const current = buckets.get(id);
  if (!current || now > current.resetAt) {
    buckets.set(id, { count: 1, resetAt: now + windowMs });
    return false;
  }
  current.count += 1;
  return current.count > max;
}
