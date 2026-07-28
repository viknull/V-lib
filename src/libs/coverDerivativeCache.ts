import { createHash, randomUUID } from 'node:crypto';
import { sep } from 'node:path';
import {
  runtimeMakeDirectory,
  runtimeChildPath,
  runtimeReadDirectory,
  runtimeReadFile,
  runtimeRename,
  runtimeStat,
  runtimeUnlink,
  runtimeWriteFile,
} from '@/libs/runtimeFileAccess';

export type CoverDerivativeFormat = 'jpeg' | 'webp';

const CACHE_ROOT = process.env.COVER_DERIVATIVE_CACHE_DIR
  ?? process.cwd().concat(sep, 'data', sep, 'cache', sep, 'covers');
const configuredMaxMb = Number.parseInt(process.env.COVER_DERIVATIVE_CACHE_MB ?? '2048', 10);
const MAX_BYTES = (Number.isFinite(configuredMaxMb) ? Math.max(128, configuredMaxMb) : 2048)
  * 1024 * 1024;
const PRUNE_INTERVAL_MS = 10 * 60_000;

let directoryReady: Promise<void> | null = null;
let lastPruneAt = 0;
let prunePromise: Promise<void> | null = null;

function ensureDirectory(): Promise<void> {
  if (!directoryReady) {
    directoryReady = runtimeMakeDirectory(CACHE_ROOT);
  }
  return directoryReady;
}

function cachePath(key: string, format: CoverDerivativeFormat): string {
  const digest = createHash('sha256').update(key).digest('hex');
  return runtimeChildPath(CACHE_ROOT, `${digest}.${format === 'webp' ? 'webp' : 'jpg'}`);
}

export async function readCoverDerivative(
  key: string,
  format: CoverDerivativeFormat,
): Promise<Buffer | null> {
  try {
    return await runtimeReadFile(cachePath(key, format));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('[coverDerivativeCache] read failed:', (error as Error).message);
    }
    return null;
  }
}

export async function writeCoverDerivative(
  key: string,
  format: CoverDerivativeFormat,
  value: Buffer,
): Promise<void> {
  await ensureDirectory();
  const destination = cachePath(key, format);
  const temporary = `${destination}.${randomUUID()}.tmp`;

  try {
    await runtimeWriteFile(temporary, value);
    await runtimeRename(temporary, destination);
  } catch (error) {
    await runtimeUnlink(temporary).catch(() => {});
    // Another process may have won the atomic write race.
    try {
      await runtimeStat(destination);
    } catch {
      console.warn('[coverDerivativeCache] write failed:', (error as Error).message);
    }
  }

  schedulePrune();
}

function schedulePrune(): void {
  const now = Date.now();
  if (prunePromise || now - lastPruneAt < PRUNE_INTERVAL_MS) return;
  lastPruneAt = now;
  prunePromise = pruneCache().finally(() => {
    prunePromise = null;
  });
}

async function pruneCache(): Promise<void> {
  await ensureDirectory();
  const entries = await runtimeReadDirectory(CACHE_ROOT);
  const files = await Promise.all(entries
    .filter((entry) => entry.isFile() && (entry.name.endsWith('.jpg') || entry.name.endsWith('.webp')))
    .map(async (entry) => {
      const path = runtimeChildPath(CACHE_ROOT, entry.name);
      const info = await runtimeStat(path);
      return { path, size: info.size, mtimeMs: info.mtimeMs };
    }));

  let totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  if (totalBytes <= MAX_BYTES) return;

  files.sort((left, right) => left.mtimeMs - right.mtimeMs);
  for (const file of files) {
    if (totalBytes <= MAX_BYTES * 0.9) break;
    await runtimeUnlink(file.path).catch(() => {});
    totalBytes -= file.size;
  }
}

export function getCoverDerivativeCacheRoot(): string {
  return CACHE_ROOT;
}
