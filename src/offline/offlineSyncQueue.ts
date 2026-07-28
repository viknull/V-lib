import { OFFLINE_STORES, deleteMany, readAllFromStore, readStore, writeStore } from './db';
import { isOnline } from './network';
import type { OfflineProgressRecord, SyncQueueRecord } from './types';

let flushPromise: Promise<void> | null = null;

function isProgressRecord(value: unknown): value is OfflineProgressRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<OfflineProgressRecord>;
  return Number.isSafeInteger(record.bookId)
    && record.bookId! > 0
    && typeof record.updatedAt === 'number';
}

function newerProgress(
  left: OfflineProgressRecord | undefined,
  right: OfflineProgressRecord,
): OfflineProgressRecord {
  return !left || right.updatedAt >= left.updatedAt ? right : left;
}

async function pendingProgress(): Promise<{
  records: OfflineProgressRecord[];
  legacyIdsByBook: Map<number, number[]>;
}> {
  const [storedProgress, legacyQueue] = await Promise.all([
    readAllFromStore<OfflineProgressRecord>(OFFLINE_STORES.progress),
    readAllFromStore<SyncQueueRecord>(OFFLINE_STORES.queue).catch(() => []),
  ]);
  const recordsByBook = new Map<number, OfflineProgressRecord>();
  const legacyIdsByBook = new Map<number, number[]>();

  for (const progress of storedProgress) {
    if (progress.dirty && isProgressRecord(progress)) {
      recordsByBook.set(progress.bookId, newerProgress(recordsByBook.get(progress.bookId), progress));
    }
  }

  // Version 1 stored duplicate progress payloads in an auto-increment queue.
  // Drain those records once for existing installations, but never enqueue new
  // ones: offline_progress is already a latest-value-per-book durable outbox.
  for (const item of legacyQueue) {
    if (item.type !== 'progress' || !isProgressRecord(item.payload)) continue;
    const progress = item.payload;
    recordsByBook.set(progress.bookId, newerProgress(recordsByBook.get(progress.bookId), progress));
    if (item.id != null) {
      const ids = legacyIdsByBook.get(progress.bookId) ?? [];
      ids.push(item.id);
      legacyIdsByBook.set(progress.bookId, ids);
    }
  }

  return {
    records: [...recordsByBook.values()].sort((left, right) => left.updatedAt - right.updatedAt),
    legacyIdsByBook,
  };
}

async function postProgress(progress: OfflineProgressRecord): Promise<void> {
  const response = await fetch(`/api/books/${progress.bookId}/progress`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({
      cfi: progress.cfi ?? progress.locationCfi,
      sectionId: progress.sectionId,
      sectionIndex: progress.sectionIndex,
      sectionHref: progress.sectionHref,
      fraction: progress.fraction,
      scrollPosition: progress.scrollPosition,
      isCompleted: progress.isCompleted,
    }),
  });

  if (!response.ok) throw new Error(`HTTP ${response.status}`);
}

async function markProgressSynced(progress: OfflineProgressRecord): Promise<void> {
  const current = await readStore<OfflineProgressRecord>(OFFLINE_STORES.progress, progress.bookId);
  // A newer reader event may have arrived while the request was in flight.
  // Never mark that newer position as synced with the older response.
  if (!current?.dirty || current.updatedAt !== progress.updatedAt) return;
  await writeStore<OfflineProgressRecord>(OFFLINE_STORES.progress, { ...current, dirty: false });
}

async function flushPendingProgress(): Promise<void> {
  if (!isOnline()) return;

  // Usually one pass is enough. Extra passes pick up positions written while
  // an earlier POST was in flight without starting concurrent flush loops.
  for (let pass = 0; pass < 10 && isOnline(); pass++) {
    const pending = await pendingProgress();
    if (pending.records.length === 0) return;
    let failed = false;

    for (const progress of pending.records) {
      try {
        await postProgress(progress);
        await markProgressSynced(progress);
        const legacyIds = pending.legacyIdsByBook.get(progress.bookId) ?? [];
        await deleteMany(OFFLINE_STORES.queue, legacyIds);
      } catch {
        // Keep the latest local record dirty. The online event, application
        // startup or the next progress update will retry it.
        failed = true;
      }
    }

    if (failed) return;
  }
}

export function flushOfflineSyncQueue(): Promise<void> {
  if (!isOnline()) return Promise.resolve();
  if (flushPromise) return flushPromise;

  flushPromise = flushPendingProgress().finally(() => {
    flushPromise = null;
  });
  return flushPromise;
}

export function startOfflineSyncQueue(): () => void {
  if (typeof window === 'undefined') return () => {};

  const flush = () => {
    flushOfflineSyncQueue().catch((error) => {
      console.warn('[offline] sync failed:', error);
    });
  };

  window.addEventListener('online', flush);
  flush();

  return () => window.removeEventListener('online', flush);
}
