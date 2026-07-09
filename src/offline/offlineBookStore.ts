import type { Book, BookSection } from '@/types';
import { OFFLINE_STORES, deleteMany, deleteStore, readAllByIndex, readAllFromStore, readStore, writeStore } from './db';
import { enqueueProgressUpdate, flushOfflineSyncQueue } from './offlineSyncQueue';
import type {
  OfflineBookFileRecord,
  OfflineBookRecord,
  OfflineBookSectionsRecord,
  OfflineProgressRecord,
  OfflineSaveResult,
} from './types';

const RUNTIME_CACHE = 'book-lib-v6-runtime';

function fileKey(bookId: number, format?: string): string {
  return `${bookId}:${(format || 'primary').toLowerCase()}`;
}

function mimeForFormat(format?: string): string {
  const ext = (format || '').toLowerCase();
  const mimeTypes: Record<string, string> = {
    epub: 'application/epub+zip',
    fb2: 'application/x-fictionbook+xml',
    fbz: 'application/x-fictionbook+xml',
    pdf: 'application/pdf',
    mobi: 'application/x-mobipocket-ebook',
    azw: 'application/vnd.amazon.mobi',
    azw3: 'application/vnd.amazon.mobi8-ebook',
    cbz: 'application/vnd.comicbook+zip',
    txt: 'text/plain',
    md: 'text/markdown',
    djvu: 'image/vnd.djvu',
  };
  return mimeTypes[ext] || 'application/octet-stream';
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { credentials: 'include' });
  if (!response.ok) throw new Error(`${url} failed with HTTP ${response.status}`);
  return response.json() as Promise<T>;
}

async function fetchOptionalBlob(url: string): Promise<Blob | null> {
  try {
    const response = await fetch(url, { credentials: 'include' });
    if (!response.ok) return null;
    return response.blob();
  } catch {
    return null;
  }
}

function extractStaticAssetUrls(html: string): string[] {
  if (typeof window === 'undefined') return [];

  const urls = new Set<string>();
  const patterns = [
    /(?:src|href)="([^"]+)"/g,
    /(?:src|href)='([^']+)'/g,
  ];

  for (const pattern of patterns) {
    for (const match of html.matchAll(pattern)) {
      const rawUrl = match[1];
      if (!rawUrl) continue;

      try {
        const url = new URL(rawUrl, window.location.origin);
        if (url.origin === window.location.origin && url.pathname.startsWith('/_next/static/')) {
          urls.add(`${url.pathname}${url.search}`);
        }
      } catch {
        // Ignore malformed asset URLs in generated HTML.
      }
    }
  }

  return [...urls];
}

async function cacheReaderShell(bookId: number): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window)) return;

  const readerUrl = `/reader/${bookId}`;
  const response = await fetch(readerUrl, { credentials: 'include' });
  if (!response.ok) return;

  const responseForCache = response.clone();
  const html = await response.text();
  const cache = await caches.open(RUNTIME_CACHE);
  await cache.put(readerUrl, responseForCache);

  await Promise.allSettled(
    extractStaticAssetUrls(html).map(async (assetUrl) => {
      const cached = await cache.match(assetUrl);
      if (cached) return;

      const assetResponse = await fetch(assetUrl, { credentials: 'include' });
      if (assetResponse.ok) {
        await cache.put(assetUrl, assetResponse.clone());
      }
    }),
  );
}

export async function cacheOfflineReaderShells(): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;

  const records = await listOfflineBooks();
  await Promise.allSettled(records.map((record) => cacheReaderShell(record.bookId)));
}

export async function saveBookOffline(bookId: number): Promise<OfflineSaveResult> {
  const [{ book }, sectionsResponse, progressResponse] = await Promise.all([
    fetchJson<{ book: Book }>(`/api/books/${bookId}`),
    fetchJson<{ sections: BookSection[] }>(`/api/books/${bookId}/sections`).catch(() => ({ sections: [] })),
    fetchJson<{ progress: any }>(`/api/books/${bookId}/progress`).catch(() => ({ progress: null })),
  ]);

  const format = (book.primaryFormat || book.formats?.[0] || 'primary').toLowerCase();
  const fileResponse = await fetch(`/api/books/${bookId}/file`, { credentials: 'include' });
  if (!fileResponse.ok) throw new Error(`Book file failed with HTTP ${fileResponse.status}`);

  const blob = await fileResponse.blob();
  const coverBlob = await fetchOptionalBlob(`/api/covers/${bookId}`);
  const now = Date.now();

  await writeStore<OfflineBookFileRecord>(OFFLINE_STORES.files, {
    key: fileKey(bookId, format),
    bookId,
    format,
    blob,
    sizeBytes: blob.size,
    mimeType: blob.type || mimeForFormat(format),
    savedAt: now,
  });

  await writeStore<OfflineBookSectionsRecord>(OFFLINE_STORES.sections, {
    bookId,
    sections: sectionsResponse.sections ?? [],
    savedAt: now,
  });

  if (progressResponse.progress) {
    await writeStore<OfflineProgressRecord>(OFFLINE_STORES.progress, {
      bookId,
      ...progressResponse.progress,
      cfi: progressResponse.progress.locationCfi,
      updatedAt: now,
      dirty: false,
    });
  }

  await writeStore<OfflineBookRecord>(OFFLINE_STORES.books, {
    bookId,
    book,
    primaryFormat: book.primaryFormat,
    formats: book.formats,
    coverBlob,
    savedAt: now,
    updatedAt: now,
    sizeBytes: blob.size + (coverBlob?.size ?? 0),
    isComplete: true,
  });

  await cacheReaderShell(bookId).catch(() => {});

  return { bookId, sizeBytes: blob.size, savedAt: now };
}

export async function removeBookOffline(bookId: number): Promise<void> {
  const files = await readAllByIndex<OfflineBookFileRecord>(OFFLINE_STORES.files, 'bookId', bookId);
  await deleteMany(OFFLINE_STORES.files, files.map((file) => file.key));
  await deleteStore(OFFLINE_STORES.sections, bookId);
  await deleteStore(OFFLINE_STORES.books, bookId);
}

export async function isBookSavedOffline(bookId: number): Promise<boolean> {
  const record = await readStore<OfflineBookRecord>(OFFLINE_STORES.books, bookId);
  return Boolean(record?.isComplete);
}

export async function getOfflineBook(bookId: number): Promise<OfflineBookRecord | null> {
  return readStore<OfflineBookRecord>(OFFLINE_STORES.books, bookId);
}

export async function getOfflineBookFile(
  bookId: number,
  format?: string,
  allowFallback = true,
): Promise<OfflineBookFileRecord | null> {
  if (format) {
    const direct = await readStore<OfflineBookFileRecord>(OFFLINE_STORES.files, fileKey(bookId, format));
    if (direct) return direct;
  }

  if (!allowFallback) return null;

  const files = await readAllByIndex<OfflineBookFileRecord>(OFFLINE_STORES.files, 'bookId', bookId);
  return files[0] ?? null;
}

export async function getOfflineSections(bookId: number): Promise<BookSection[] | null> {
  const record = await readStore<OfflineBookSectionsRecord>(OFFLINE_STORES.sections, bookId);
  return record?.sections ?? null;
}

export async function listOfflineBooks(): Promise<OfflineBookRecord[]> {
  const records = await readAllFromStore<OfflineBookRecord>(OFFLINE_STORES.books);
  return records
    .filter((record) => record.isComplete)
    .sort((a, b) => b.savedAt - a.savedAt);
}

export async function getOfflineProgress(bookId: number): Promise<OfflineProgressRecord | null> {
  return readStore<OfflineProgressRecord>(OFFLINE_STORES.progress, bookId);
}

export async function saveOfflineProgress(
  bookId: number,
  progress: Partial<OfflineProgressRecord>,
  dirty = true,
): Promise<OfflineProgressRecord> {
  if (!Number.isFinite(bookId)) {
    throw new Error(`Invalid bookId for offline progress: ${bookId}`);
  }

  const normalizedBookId = Math.trunc(bookId);
  const record: OfflineProgressRecord = {
    ...progress,
    bookId: normalizedBookId,
    cfi: progress.cfi ?? progress.locationCfi,
    locationCfi: progress.locationCfi ?? progress.cfi,
    updatedAt: Date.now(),
    dirty,
  };

  await writeStore<OfflineProgressRecord>(OFFLINE_STORES.progress, record);
  if (dirty) await enqueueProgressUpdate(normalizedBookId, record);
  if (dirty && typeof navigator !== 'undefined' && navigator.onLine) {
    flushOfflineSyncQueue().catch(() => {});
  }
  return record;
}

export function formatOfflineSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
