const RUNTIME_CACHE = 'book-lib-v6-runtime';

export async function warmOfflineEntry(): Promise<void> {
  if (!('caches' in window)) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;

  const response = await fetch('/offline', { credentials: 'include' });
  if (!response.ok) return;

  const cache = await caches.open(RUNTIME_CACHE);
  await cache.put('/offline', response.clone());
}
