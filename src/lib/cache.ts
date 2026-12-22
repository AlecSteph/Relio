/**
 * Cache en mémoire, à durée limitée, pour ne pas repayer une recherche
 * identique. Rien n'est écrit sur disque : aucune donnée personnelle ne
 * reste stockée après l'expiration ou le redémarrage du serveur.
 */

type Entry<T> = { value: T; expiresAt: number };

const TTL_MS = 6 * 60 * 60 * 1000;
const MAX_ENTRIES = 200;
const store = new Map<string, Entry<unknown>>();

export function getCached<T>(key: string): T | null {
  const entry = store.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    store.delete(key);
    return null;
  }
  return entry.value as T;
}

export function setCached<T>(key: string, value: T) {
  if (store.size >= MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
  store.set(key, { value, expiresAt: Date.now() + TTL_MS });
}
