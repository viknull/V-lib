importScripts("/precache-manifest.js");

const CACHE_VERSION = "book-lib-v6";
const APP_CACHE = `${CACHE_VERSION}-app`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;

const APP_ASSETS = [
  "/offline",
  "/manifest.webmanifest",
  "/offline-fallback.html",
  "/icons/book-lib.svg",
  "/icons/book-lib-192.png",
  "/icons/book-lib-512.png"
];

const PRECACHE_ASSETS = Array.isArray(self.__BOOK_LIB_PRECACHE)
  ? self.__BOOK_LIB_PRECACHE
  : [];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(APP_CACHE)
      .then((cache) => cache.addAll([...APP_ASSETS, ...PRECACHE_ASSETS]))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => !key.startsWith(CACHE_VERSION))
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(RUNTIME_CACHE);
    cache.put(request, response.clone());
  }
  return response;
}

async function getOfflinePage() {
  return (await caches.match("/offline")) || (await caches.match("/offline-fallback.html"));
}

async function navigationFallback(request) {
  const url = new URL(request.url);

  if (url.pathname !== "/offline") {
    return Response.redirect(new URL("/offline", self.location.origin).toString(), 302);
  }

  const offlinePage = await getOfflinePage();
  if (offlinePage) return offlinePage;
  return new Response("Offline", {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8" }
  });
}

async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(RUNTIME_CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    return navigationFallback(request);
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request));
    return;
  }

  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/fonts/") ||
    url.pathname.startsWith("/pdfjs/") ||
    url.pathname === "/api/djvujs" ||
    url.pathname.startsWith("/api/pdfjs/") ||
    url.pathname === "/manifest.webmanifest" ||
    url.pathname.startsWith("/icons/")
  ) {
    event.respondWith(cacheFirst(request));
  }
});
