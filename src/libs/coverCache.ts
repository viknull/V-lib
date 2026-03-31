/**
 * In-memory LRU cache for cover images (JXL buffers read from archives).
 *
 * Keyed by bookId string. Evicts oldest entries when total size exceeds
 * MAX_BYTES (default 100 MB, overridable via COVER_CACHE_MB env var).
 *
 * Also provides in-flight deduplication: concurrent requests for the same
 * bookId share a single archive-read promise instead of each reading independently.
 */

const MAX_BYTES = parseInt(process.env.COVER_CACHE_MB ?? '100', 10) * 1024 * 1024;

/** LRU map — insertion order = LRU order (oldest first) */
const lru = new Map<string, Buffer>();
let totalBytes = 0;

function lruGet(key: string): Buffer | undefined {
  const v = lru.get(key);
  if (!v) return undefined;
  // Refresh: move to end (most recently used)
  lru.delete(key);
  lru.set(key, v);
  return v;
}

function lruSet(key: string, buf: Buffer): void {
  if (buf.length > MAX_BYTES) return; // single item larger than cache — skip
  const existing = lru.get(key);
  if (existing) {
    totalBytes -= existing.length;
    lru.delete(key);
  }
  // Evict oldest until there is room
  for (const [k, v] of lru) {
    if (totalBytes + buf.length <= MAX_BYTES) break;
    lru.delete(k);
    totalBytes -= v.length;
  }
  lru.set(key, buf);
  totalBytes += buf.length;
}

export function cacheGet(bookId: string): Buffer | undefined {
  return lruGet(bookId);
}

export function cacheSet(bookId: string, buf: Buffer): void {
  lruSet(bookId, buf);
}

export function cacheStats(): { entries: number; totalMB: string } {
  return { entries: lru.size, totalMB: (totalBytes / 1024 / 1024).toFixed(1) };
}

/** In-flight deduplication: bookId → running promise */
const inflight = new Map<string, Promise<Buffer | null>>();

/**
 * Execute `fn` at most once per `key` at a time.
 * Concurrent calls with the same key wait on the same promise.
 */
export function withDedup(key: string, fn: () => Promise<Buffer | null>): Promise<Buffer | null> {
  const existing = inflight.get(key);
  if (existing) return existing;

  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
