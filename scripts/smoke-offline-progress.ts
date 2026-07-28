#!/usr/bin/env tsx

import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: globalThis,
});

let online = false;
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    get onLine() { return online; },
  },
});

interface PostedProgress {
  bookId: number;
  cfi?: string;
}

const posted: PostedProgress[] = [];
let blockedBookId: number | null = null;
let requestStarted: (() => void) | null = null;
let releaseRequest: (() => void) | null = null;

globalThis.fetch = async (input, init) => {
  const url = String(input);
  const match = /\/api\/books\/(\d+)\/progress/.exec(url);
  assert(match, `Unexpected sync URL: ${url}`);
  const body = JSON.parse(String(init?.body ?? '{}')) as { cfi?: string };
  const bookId = Number(match[1]);
  posted.push({ bookId, cfi: body.cfi });

  if (blockedBookId === bookId) {
    blockedBookId = null;
    requestStarted?.();
    await new Promise<void>((resolve) => { releaseRequest = resolve; });
  }

  return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
};

async function main(): Promise<void> {
  const { OFFLINE_STORES, readAllFromStore, readStore, writeStore } = await import('../src/offline/db');
  const { getOfflineProgress, saveOfflineProgress } = await import('../src/offline/offlineBookStore');
  const { flushOfflineSyncQueue } = await import('../src/offline/offlineSyncQueue');

  // A first save used to throw DataError while inserting { id: undefined } into
  // the auto-increment sync_queue store. New writes use offline_progress itself
  // as the durable latest-value outbox and do not duplicate the payload.
  await saveOfflineProgress(42, { cfi: 'epubcfi(/6/2)', fraction: 0.1, sectionIndex: 0 });
  const initial = await getOfflineProgress(42);
  assert.equal(initial?.dirty, true);
  assert.equal(initial?.cfi, 'epubcfi(/6/2)');
  assert.deepEqual(await readAllFromStore(OFFLINE_STORES.queue), []);

  online = true;
  await flushOfflineSyncQueue();
  assert.equal((await getOfflineProgress(42))?.dirty, false);
  assert.deepEqual(posted.at(-1), { bookId: 42, cfi: 'epubcfi(/6/2)' });

  // If a new page arrives while an older POST is in flight, the old response
  // must not mark the newer local position clean. The single-flight loop sends
  // the latest value in a second pass.
  online = false;
  await saveOfflineProgress(43, { cfi: 'pdf:1', fraction: 0.01, sectionIndex: 0 });
  online = true;
  blockedBookId = 43;
  const started = new Promise<void>((resolve) => { requestStarted = resolve; });
  const flushing = flushOfflineSyncQueue();
  await started;
  await saveOfflineProgress(43, { cfi: 'pdf:9', fraction: 0.09, sectionIndex: 8 });
  releaseRequest?.();
  await flushing;

  const racePosts = posted.filter((item) => item.bookId === 43);
  assert.deepEqual(racePosts.map((item) => item.cfi), ['pdf:1', 'pdf:9']);
  const latest = await readStore<{ cfi?: string; dirty: boolean }>(OFFLINE_STORES.progress, 43);
  assert.equal(latest?.cfi, 'pdf:9');
  assert.equal(latest?.dirty, false);

  // Drain valid records left by the version-1 queue implementation.
  await writeStore(OFFLINE_STORES.queue, {
    type: 'progress',
    bookId: 44,
    payload: {
      bookId: 44,
      cfi: 'djvu:3',
      locationCfi: 'djvu:3',
      fraction: 0.3,
      sectionIndex: 2,
      updatedAt: Date.now(),
      dirty: true,
    },
    createdAt: Date.now(),
    updatedAt: Date.now(),
    attemptCount: 0,
  });
  await flushOfflineSyncQueue();
  assert.deepEqual(await readAllFromStore(OFFLINE_STORES.queue), []);
  assert.deepEqual(posted.at(-1), { bookId: 44, cfi: 'djvu:3' });

  console.log(JSON.stringify({
    firstSave: 'ok',
    concurrentLatestWins: true,
    legacyQueueDrained: true,
    posts: posted,
  }, null, 2));
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
