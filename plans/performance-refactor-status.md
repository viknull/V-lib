# Performance refactor — verified status

**Updated:** 15 July 2026<br />
**Schema:** v15<br />
**Status:** implementation complete; production database rollout remains an explicit operator action.

This document supersedes the implementation advice in `PLAN_IMP_1.md`,
`PLAN_IMP_2.md`, `PLAN_IMP_3.md`, and `PLAN_IMP_TEMPDB.md`. Those files are
kept as design history. Their target outcomes were retained, but several
mechanisms were replaced after profiling showed safer or faster alternatives.

## Implemented architecture

- One SQLite writer per catalog-wide job, protected by a cross-process lease.
- Filesystem metadata extraction uses a bounded persistent worker-thread pool;
  SQLite writes remain sequential and transactional in the import worker.
- Files above the metadata memory limit are hashed as streams and use filename
  fallback, preventing an individual large file from exhausting the heap.
- Enum lookup is a bounded LRU with one-statement UPSERT/RETURNING. Repeated
  genre enrichment is cached and does not issue an UPSERT per book.
- Deduplication uses bounded in-memory maps for small catalogs and temporary
  indexed SQLite lookup tables for large catalogs.
- Junction rows are inserted in multi-row chunks; prepared statements are
  scoped to their SQLite connection.
- Book list pagination uses opaque keyset cursors and exact-direction partial
  indexes. Numeric page jumps retain an OFFSET compatibility fallback.
- Facet lookup probes reverse junction indexes from compact enum tables. Filter
  metadata is persisted and recomputed only for libraries changed by an import.
- INPX export uses an ID watermark or exact database snapshot, bounded pages,
  batched relation hydration, persistent prepared statements, grouped archive
  extraction, and atomic publication of the completed output tree.
- Long-lived SQLite connections use bounded `PRAGMA optimize`; request/runtime
  checkpoints are `PASSIVE`. Blocking `TRUNCATE` and `VACUUM` are confined to
  an explicit guarded maintenance command.

## Verified performance

Measured on the local Windows workspace. Threshold commands create disposable
databases and fail when a regression exceeds the configured budget.

| Scenario | Result |
| --- | ---: |
| Synthetic catalog | 500,000 books / 438.2 MiB |
| First catalog page p95 | 2.87 ms |
| Deep year cursor p95 | 37.62 ms |
| Deep title cursor p95 | 2.63 ms |
| Exact author filter p95 | 1.15 ms |
| Author autocomplete p95 | 1.44 ms |
| INPX metadata page (2,000 books) p95 | 34.75 ms |
| Cold facets for 450,000-book library | 176.47 ms |
| Import writer, 100,000 books | 7.97 s / 12,545 books/s |
| Full test filesystem import, 1 → 4 metadata workers | 3.24 s → 2.52 s |
| Test catalog filesystem scan | 315 files in 3.43 s |

The 100k writer target from the archived plans was at least 8,200 books/s; the
verified implementation reaches 12,545 books/s while also rebuilding FTS,
indexes, planner statistics, and filter metadata.

## Regression commands

```bash
pnpm check
pnpm perf:catalog:check
pnpm perf:import-writer:check
pnpm filesystem:metadata:smoke
pnpm filesystem:smoke
pnpm filesystem:scan:smoke
pnpm export:inpx:smoke
pnpm db:maintenance:smoke
pnpm book:file:smoke
```

Operational diagnostics and maintenance:

```bash
pnpm db:doctor -- --integrity
pnpm db:maintain
pnpm db:vacuum                 # vacuums only when the free-page threshold is met
```

`db:vacuum` refuses to run while catalog/admin jobs are active, requires enough
free disk space, and requires a successful blocking checkpoint. It is not part
of application startup or an import request.

## Deliberate deviations from the archived plans

- `locking_mode=EXCLUSIVE` was not adopted because it prevents concurrent
  readers and conflicts with the multi-process web/worker architecture.
- Runtime `wal_checkpoint(TRUNCATE)` was replaced by `PASSIVE`; retained WAL
  size is capped with `journal_size_limit`.
- Full recurring `ANALYZE` was replaced by bounded `PRAGMA optimize`, following
  current SQLite guidance for large and long-lived databases.
- Full enum preload and an intermediate copy of all source rows were not used.
  Bounded caches, disk-backed dedup, streaming import, and worker extraction
  exceed the performance targets without a second catalog-sized copy.
- Parallel SQLite batch writers were not used. CPU/I/O extraction is parallel;
  the database writer remains single and deterministic.

## Production rollout

The checked-in application expects schema v15. Updating an existing production
database remains intentionally explicit:

1. Stop catalog-writing jobs and create a database backup.
2. Run the migration command against the intended database.
3. Run `db:doctor -- --integrity` and the application smoke checks.
4. Run `db:vacuum` only if the doctor reports material free-page waste and an
   offline maintenance window is available.

The refactor does not silently migrate or vacuum `data/library.db` during tests.
