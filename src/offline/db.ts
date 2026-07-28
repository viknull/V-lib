const DB_NAME = 'book-lib-offline';
const DB_VERSION = 1;

export const OFFLINE_STORES = {
  books: 'offline_books',
  files: 'offline_book_files',
  sections: 'offline_book_sections',
  progress: 'offline_progress',
  queue: 'sync_queue',
  meta: 'offline_meta',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function ensureBrowser(): void {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    throw new Error('IndexedDB is not available in this environment');
  }
}

function createSchema(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains(OFFLINE_STORES.books)) {
    const store = db.createObjectStore(OFFLINE_STORES.books, { keyPath: 'bookId' });
    store.createIndex('savedAt', 'savedAt');
    store.createIndex('updatedAt', 'updatedAt');
    store.createIndex('title', 'book.title');
  }

  if (!db.objectStoreNames.contains(OFFLINE_STORES.files)) {
    const store = db.createObjectStore(OFFLINE_STORES.files, { keyPath: 'key' });
    store.createIndex('bookId', 'bookId');
  }

  if (!db.objectStoreNames.contains(OFFLINE_STORES.sections)) {
    db.createObjectStore(OFFLINE_STORES.sections, { keyPath: 'bookId' });
  }

  if (!db.objectStoreNames.contains(OFFLINE_STORES.progress)) {
    db.createObjectStore(OFFLINE_STORES.progress, { keyPath: 'bookId' });
  }

  if (!db.objectStoreNames.contains(OFFLINE_STORES.queue)) {
    const store = db.createObjectStore(OFFLINE_STORES.queue, { keyPath: 'id', autoIncrement: true });
    store.createIndex('type', 'type');
    store.createIndex('bookId', 'bookId');
    store.createIndex('createdAt', 'createdAt');
  }

  if (!db.objectStoreNames.contains(OFFLINE_STORES.meta)) {
    db.createObjectStore(OFFLINE_STORES.meta, { keyPath: 'key' });
  }
}

export function openOfflineDb(): Promise<IDBDatabase> {
  ensureBrowser();
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => createSchema(request.result);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open offline database'));
    request.onblocked = () => reject(new Error('Offline database upgrade is blocked by another tab'));
  });

  return dbPromise;
}

export async function readStore<T>(storeName: string, key: IDBValidKey): Promise<T | null> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const request = tx.objectStore(storeName).get(key);
    request.onsuccess = () => resolve((request.result as T | undefined) ?? null);
    request.onerror = () => reject(request.error);
  });
}

export async function writeStore<T>(storeName: string, value: T): Promise<void> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const request = tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    request.onerror = () => reject(request.error ?? new Error(`Failed to write ${storeName}`));
    tx.onabort = () => reject(tx.error ?? new Error(`Writing ${storeName} was aborted`));
  });
}

export async function deleteStore(storeName: string, key: IDBValidKey): Promise<void> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function readAllFromStore<T>(storeName: string): Promise<T[]> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const request = tx.objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result as T[]);
    request.onerror = () => reject(request.error);
  });
}

export async function readAllByIndex<T>(storeName: string, indexName: string, key: IDBValidKey): Promise<T[]> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const request = tx.objectStore(storeName).index(indexName).getAll(key);
    request.onsuccess = () => resolve(request.result as T[]);
    request.onerror = () => reject(request.error);
  });
}

export async function deleteMany(storeName: string, keys: IDBValidKey[]): Promise<void> {
  if (keys.length === 0) return;
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    for (const key of keys) store.delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
