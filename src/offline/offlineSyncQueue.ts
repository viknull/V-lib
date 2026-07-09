import { OFFLINE_STORES, deleteStore, readAllFromStore, writeStore } from './db';
import { isOnline } from './network';
import type { OfflineProgressRecord, SyncQueueRecord } from './types';

export async function enqueueProgressUpdate(bookId: number, payload: OfflineProgressRecord): Promise<void> {
  const now = Date.now();
  const all = await readAllFromStore<SyncQueueRecord>(OFFLINE_STORES.queue);
  const existing = all.find((item) => item.type === 'progress' && item.bookId === bookId);

  await writeStore<SyncQueueRecord>(OFFLINE_STORES.queue, {
    id: existing?.id,
    type: 'progress',
    bookId,
    payload,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    attemptCount: existing?.attemptCount ?? 0,
    lastError: existing?.lastError,
  });
}

async function markProgressSynced(bookId: number): Promise<void> {
  const all = await readAllFromStore<OfflineProgressRecord>(OFFLINE_STORES.progress);
  const progress = all.find((item) => item.bookId === bookId);
  if (!progress) return;
  await writeStore<OfflineProgressRecord>(OFFLINE_STORES.progress, { ...progress, dirty: false });
}

export async function flushOfflineSyncQueue(): Promise<void> {
  if (!isOnline()) return;

  const queue = await readAllFromStore<SyncQueueRecord>(OFFLINE_STORES.queue);
  for (const item of queue.sort((a, b) => a.createdAt - b.createdAt)) {
    if (item.type !== 'progress') continue;

    try {
      const progress = item.payload as OfflineProgressRecord;
      const response = await fetch(`/api/books/${item.bookId}/progress`, {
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
      if (item.id != null) await deleteStore(OFFLINE_STORES.queue, item.id);
      await markProgressSynced(item.bookId);
    } catch (error) {
      await writeStore<SyncQueueRecord>(OFFLINE_STORES.queue, {
        ...item,
        attemptCount: item.attemptCount + 1,
        updatedAt: Date.now(),
        lastError: error instanceof Error ? error.message : String(error),
      });
    }
  }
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
