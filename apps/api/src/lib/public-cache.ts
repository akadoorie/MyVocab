/**
 * Same-for-everyone data (settings, languages, topics, stored counts) kept for a short time in the
 * Cloudflare Cache API of the data centre (security safeguard 3, PRD §11.2). Never anything that
 * depends on who asks: callers add per-user parts after reading the cached value. The responses to
 * the browser stay `no-store`; this cache only spares D1 reads.
 */
export type PublicCache = <T>(key: string, compute: () => Promise<T>) => Promise<T>;

/** A synthetic origin: cache keys must be URLs, and this one can never collide with a real page. */
const CACHE_ORIGIN = 'https://public-cache.myvocab.invalid';

function defaultCache(): Cache | null {
  try {
    const storage = (globalThis as { caches?: CacheStorage & { default?: Cache } }).caches;
    return storage?.default ?? null;
  } catch {
    return null;
  }
}

/** `seconds` = 0 turns the cache off (tests, unless a test turns it on). */
export function createPublicCache(seconds: number, cache = defaultCache()): PublicCache {
  if (seconds <= 0 || !cache) return (_key, compute) => compute();
  return async <T>(key: string, compute: () => Promise<T>): Promise<T> => {
    const url = `${CACHE_ORIGIN}/${encodeURIComponent(key)}`;
    const hit = await cache.match(url).catch(() => undefined);
    if (hit) return hit.json<T>();
    const value = await compute();
    await cache
      .put(
        url,
        new Response(JSON.stringify(value), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${seconds}` },
        }),
      )
      .catch(() => undefined); // a cache failure never fails the request
    return value;
  };
}
