/**
 * Size-bounded in-memory LRU for source covers and generated variants.
 *
 * The cache deliberately has no TTL: variant keys include the book update
 * version and source keys include the concrete source identity. Eviction is
 * driven by the configured memory budget.
 */

const configuredCacheMb = Number.parseInt(process.env.COVER_CACHE_MB ?? '100', 10);
const MAX_BYTES = (Number.isFinite(configuredCacheMb) ? Math.max(16, configuredCacheMb) : 100)
  * 1024 * 1024;

const lru = new Map<string, Buffer>();
let totalBytes = 0;

export function cacheGet(key: string): Buffer | undefined {
  const value = lru.get(key);
  if (!value) return undefined;
  lru.delete(key);
  lru.set(key, value);
  return value;
}

export function cacheSet(key: string, value: Buffer): void {
  if (value.length > MAX_BYTES) return;

  const previous = lru.get(key);
  if (previous) {
    totalBytes -= previous.length;
    lru.delete(key);
  }

  for (const [oldestKey, oldestValue] of lru) {
    if (totalBytes + value.length <= MAX_BYTES) break;
    lru.delete(oldestKey);
    totalBytes -= oldestValue.length;
  }

  lru.set(key, value);
  totalBytes += value.length;
}

export function cacheStats(): { entries: number; totalMB: string; maxMB: number } {
  return {
    entries: lru.size,
    totalMB: (totalBytes / 1024 / 1024).toFixed(1),
    maxMB: MAX_BYTES / 1024 / 1024,
  };
}

/** Variant key -> work already in progress. */
const inflight = new Map<string, Promise<Buffer | null>>();

/** Concurrent requests for the same key share one read/transform operation. */
export function withDedup(key: string, fn: () => Promise<Buffer | null>): Promise<Buffer | null> {
  const pending = inflight.get(key);
  if (pending) return pending;

  const work = fn().finally(() => inflight.delete(key));
  inflight.set(key, work);
  return work;
}
