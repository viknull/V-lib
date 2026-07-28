# Lighthouse + INPX performance refactor

## Baseline

Source report: Lighthouse 13.0.2, `/lib/programming`, captured against `next dev`.

| Metric | Baseline | Target |
| --- | ---: | ---: |
| Lighthouse performance | 50 (dev, not comparable to production) | >= 90 in production |
| Observed LCP | 2.99 s | < 1.5 s on LAN |
| Simulated LCP | 7.7 s | < 2.5 s |
| TBT | 492 ms | < 200 ms |
| CLS | 0.089 | < 0.05 |
| Initial transfer | 7.38 MiB | < 1.5 MiB |
| Images | 3.26 MiB / 35 requests | < 700 KiB above the fold |
| Warm card cover p95 | up to hundreds of ms | < 50 ms |

The development trace includes HMR, Next DevTools, unminified chunks and browser
extensions. Production measurements must use `pnpm build && pnpm start` and a
clean browser profile.

## Refactor phases

### 1. Cover delivery

- Fixed variants only: `card` (160 px), `card-2x` (320 px), `detail` (800 px),
  `original`; arbitrary resize parameters are intentionally rejected.
- Prefer WebP for resized browser variants; preserve original/JXL delivery when
  explicitly requested.
- Lookup order: memory derivative -> persistent derivative -> memory source ->
  archive/file -> transform.
- Raw INPX cache keys include source, archive folder and entry filename.
- Persistent derivative keys include book update version, primary source,
  requested source, variant and output format.
- Atomic writes and a bounded (default 2 GiB) persistent cache.
- At most two concurrent JXL WASM transforms by default.
- `Server-Timing` and `X-Cover-Cache` response headers for diagnosis.

### 2. Browser image scheduling

- First cover: eager, `fetchpriority=high`, visible in SSR without waiting for
  hydration.
- Remaining first-row covers: eager.
- Below-the-fold covers: `IntersectionObserver` plus a four-request queue.
- Responsive `srcset` selects 160/320 px derivatives. `sizes` mirrors the
  actual 3/5/7-column grid, page padding, gaps and the 18rem desktop sidebar;
  a regular-density desktop therefore selects the 160px candidate.
- Book `updated_at` versions URLs and enables one-year immutable browser caching.

### 3. Catalog payload

- Preserve the full `findAll` contract for editor/detail/test consumers.
- Add a catalog projection with a compact DTO and bounded description preview.
- Fetch only list columns and bounded relations for the catalog projection.
- Reduce a page from 100 to 42 items and retain cursor support.

### 4. Client boot and layout stability

- Provide filter metadata from the server layout so Sidebar HTML has its final
  dimensions before hydration.
- Track which library owns Zustand filter metadata to prevent cross-library
  snapshots.
- Mount the reader settings dialog only after it is opened.
- Use one Material icon family instead of six icon packages.
- Keep the current-user server and first-client snapshots identical.
- Render the library list from a server snapshot and hydrate the Zustand store
  from the same data, so the switcher does not appear after first paint.
- Reserve one fixed-height navigation row for the client-only PWA state. The
  unavailable explanation is exposed as a tooltip/accessibility description
  without changing the sidebar height.

### 6. WebP retention strategy

Measurements on the 20 covers from the `/lib/fiction` Lighthouse trace:

| Derivative | Average | Relative to source JXL |
| --- | ---: | ---: |
| Source JXL | 64.4 KiB | 100% |
| WebP 160, q76 | 7.8 KiB | 12% |
| WebP 320, q80 | 24.4 KiB | 38% |
| WebP 320, q74 | 20.9 KiB | 32% |

Recommended policy for a million-book catalog:

- Generate variants lazily, not for the complete import. Pre-generating every
  cover spends CPU and disk on books that may never be opened.
- Persist the high-reuse `card` and `card-2x` WebP working set. Give rare,
  large `original/detail` fallbacks a separate small budget so they cannot
  evict tens of thousands of thumbnails.
- Keep JXL pass-through for capable clients and never store a duplicate
  full-size WebP for them.
- Keep memory -> disk -> source -> transform lookup, request deduplication and
  the two-transform semaphore. These turn repeat loads into reads while
  bounding cold-load CPU and memory pressure.
- Use bounded approximate LRU per cache tier. Record recent reads in memory and
  apply them during pruning instead of touching every file on every request.
- Include transform profile (width, quality and encoder revision) in derivative
  keys before changing WebP quality; otherwise old bytes survive a quality
  configuration change under the same cache key.
- The corrected desktop `sizes` is the primary saving: it uses the existing
  7.8 KiB 160px asset instead of a 24.4 KiB 320px asset without reducing
  encoding quality. Lowering `card-2x` from q80 to q74 is a secondary option
  (about 16-20% smaller in the sample) and should follow a visual regression
  check on text-heavy covers.

### 5. Verification

- `pnpm typecheck`
- `pnpm lint`
- `pnpm perf:catalog:check`
- `pnpm perf:covers:check`
- `pnpm export:inpx:smoke`
- `pnpm build`
- Production Lighthouse: three cold-profile runs and median comparison.

## Operational settings

- `COVER_CACHE_MB` — memory source/derivative LRU, default 100 MiB.
- `COVER_DERIVATIVE_CACHE_MB` — persistent derivative budget, default 2048 MiB.
- `COVER_DERIVATIVE_CACHE_DIR` — persistent cache directory.
- `JXL_CONVERT_CONCURRENCY` — concurrent JXL transforms, default 2.
- `INPX_COVER_ARCHIVE_CACHE_MAX` — open ZIP index limit, default 32.

For deployment, terminate TLS with an HTTP/2-capable reverse proxy. Hashed Next
assets and versioned cover URLs should use immutable caching; HTML and authenticated
API responses must retain their existing private/dynamic semantics.
An HTTP/2/3-ready Caddy example is provided in `deploy/Caddyfile.example`.

## Verified result (2026-07-16)

- Production catalog HTML: 257.6 KiB uncompressed (Lighthouse baseline resource
  size: 740.6 KiB).
- The SSR LCP image is eager, high priority, responsive and not hidden; React 19
  also emits an image preload for it.
- 35 of 42 covers have no URL in SSR and enter the bounded viewport queue.
- Production initial JS: 125.9 KiB across 6 files; CSS: 116.8 KiB.
- Real 320 px INPX derivatives: 38.6–43.9 KiB WebP.
- Measured cold archive + JXL transform: about 501 ms for book 500766.
- Persistent derivative hit after process restart: 0.4–1.7 ms in the benchmark
  process; in-memory hit: 0–0.1 ms.
- Versioned production HTTP response: `max-age=31536000, immutable` with
  `Server-Timing` and `X-Cover-Cache` diagnostics.
