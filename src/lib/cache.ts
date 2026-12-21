import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import type { SearchResponse } from "./types";

const CACHE_PATH = join(process.cwd(), ".data", "search-cache.json");

type CacheFile = Record<string, SearchResponse>;

function cacheKey(query: string, department: string) {
  return `${query.trim().toLowerCase()}|${department.trim().toLowerCase()}`;
}

function readCache(): CacheFile {
  try {
    return JSON.parse(readFileSync(CACHE_PATH, "utf8")) as CacheFile;
  } catch {
    return {};
  }
}

export function getCachedSearch(query: string, department = "") {
  const cache = readCache();
  return (
    cache[cacheKey(query, department)] ??
    cache[cacheKey(query, "")] ??
    null
  );
}

export function saveCachedSearch(
  query: string,
  department: string,
  result: SearchResponse,
) {
  if (!result.data.emails?.length) return;
  try {
    mkdirSync(join(process.cwd(), ".data"), { recursive: true });
    const cache = readCache();
    cache[cacheKey(query, department)] = result;
    writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2));
  } catch {
    // cache optionnel
  }
}
