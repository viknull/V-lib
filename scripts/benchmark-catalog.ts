/**
 * Reproducible catalog read benchmark.
 *
 * The fixture is generated entirely inside SQLite, so Node memory does not
 * grow with the requested catalog size. The database lives in the OS temp
 * directory and is removed unless --keep is passed.
 *
 * Examples:
 *   pnpm perf:catalog
 *   pnpm perf:catalog -- --books 1000000 --samples 20 --assert
 *   pnpm perf:catalog -- --json
 */
import { mkdtempSync, rmSync, statSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { performance } from 'perf_hooks';

interface BenchmarkOptions {
  books: number;
  samples: number;
  assert: boolean;
  json: boolean;
  keep: boolean;
}

interface TimingSummary {
  p50: number;
  p95: number;
  min: number;
  max: number;
}

interface BenchmarkReport {
  fixture: {
    books: number;
    databaseBytes: number;
    setupMs: number;
  };
  timingsMs: Record<string, TimingSummary>;
  oneShotMs: Record<string, number>;
  memory: {
    rssBeforeBytes: number;
    rssAfterBytes: number;
    rssGrowthBytes: number;
  };
}

const DEFAULT_BOOKS = 500_000;
const DEFAULT_SAMPLES = 12;
const AUTHOR_COUNT = 20_000;
const SERIES_COUNT = 25_000;
const TAG_COUNT = 5_000;
const PRIMARY_LIBRARY_SHARE = 0.9;

const ASSERT_LIMITS_MS: Record<string, number> = {
  firstPage: 250,
  deepYearCursor: 120,
  deepTitleCursor: 120,
  exactAuthorFilter: 350,
  authorAutocomplete: 250,
  inpxPage: 400,
  coldLibraryCount: 200,
  filtersMeta: 1_200,
};

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (raw == null) return fallback;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

function parseOptions(argv: string[]): BenchmarkOptions {
  const valueAfter = (flag: string) => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const books = parsePositiveInt(valueAfter('--books'), DEFAULT_BOOKS, '--books');
  const samples = parsePositiveInt(valueAfter('--samples'), DEFAULT_SAMPLES, '--samples');
  if (books < 10_000) throw new Error('--books must be at least 10000');
  if (samples > 100) throw new Error('--samples must not exceed 100');
  return {
    books,
    samples,
    assert: argv.includes('--assert'),
    json: argv.includes('--json'),
    keep: argv.includes('--keep'),
  };
}

function percentile(sorted: number[], quantile: number): number {
  const index = Math.max(0, Math.ceil(sorted.length * quantile) - 1);
  return sorted[index];
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

function measure(
  fn: () => unknown,
  samples: number,
  warmups = 2,
): TimingSummary {
  for (let index = 0; index < warmups; index++) fn();
  const timings: number[] = [];
  for (let index = 0; index < samples; index++) {
    const startedAt = performance.now();
    fn();
    timings.push(performance.now() - startedAt);
  }
  timings.sort((left, right) => left - right);
  return {
    p50: roundMs(percentile(timings, 0.5)),
    p95: roundMs(percentile(timings, 0.95)),
    min: roundMs(timings[0]),
    max: roundMs(timings[timings.length - 1]),
  };
}

function measureOnce(fn: () => unknown): number {
  const startedAt = performance.now();
  fn();
  return roundMs(performance.now() - startedAt);
}

function insertSequence(db: any, sql: string, count: number, ...params: unknown[]): void {
  db.prepare(`
    WITH RECURSIVE sequence(value) AS (
      VALUES(1)
      UNION ALL
      SELECT value + 1 FROM sequence WHERE value < ?
    )
    ${sql}
  `).run(count, ...params);
}

function populateFixture(db: any, bookCount: number): void {
  const primaryLibraryBooks = Math.floor(bookCount * PRIMARY_LIBRARY_SHARE);
  const previousForeignKeys = db.pragma('foreign_keys', { simple: true }) as number;
  const previousSynchronous = db.pragma('synchronous', { simple: true }) as number;
  const previousWalAutocheckpoint = db.pragma('wal_autocheckpoint', { simple: true }) as number;

  db.pragma('foreign_keys = OFF');
  db.pragma('synchronous = OFF');
  db.pragma('wal_autocheckpoint = 0');
  try {
    db.transaction(() => {
      insertSequence(db, `
        INSERT INTO enum_authors (name)
        SELECT printf('Benchmark Author %05d', value) FROM sequence
      `, AUTHOR_COUNT);
      insertSequence(db, `
        INSERT INTO enum_series (name)
        SELECT printf('Benchmark Series %05d', value) FROM sequence
      `, SERIES_COUNT);
      insertSequence(db, `
        INSERT INTO enum_tags (name)
        SELECT printf('Benchmark Tag %04d', value) FROM sequence
      `, TAG_COUNT);

      const sourceId = db.prepare(`
        INSERT INTO sources (type, name, config, status, total_books)
        VALUES ('filesystem', 'Benchmark source', ?, 'active', ?)
      `).run(JSON.stringify({ root_path: 'benchmark://' }), bookCount).lastInsertRowid as number;

      insertSequence(db, `
        INSERT INTO books (
          title, author, title_sort, author_sort, year, date_added,
          library_id, primary_source_id, data_quality, created_at, updated_at
        )
        SELECT
          printf('Benchmark Book %07d', value),
          printf('Benchmark Author %05d', ((value - 1) % ?) + 1),
          printf('benchmark book %07d', value),
          printf('benchmark author %05d', ((value - 1) % ?) + 1),
          CASE WHEN value % 20 = 0 THEN NULL ELSE 1950 + (value % 76) END,
          1700000000 + value,
          CASE WHEN value <= ? THEN 1 ELSE 2 + ((value - ? - 1) % 9) END,
          ?,
          50 + (value % 50),
          1700000000 + value,
          1700000000 + value
        FROM sequence
      `, bookCount, AUTHOR_COUNT, AUTHOR_COUNT, primaryLibraryBooks, primaryLibraryBooks, sourceId);

      db.exec(`
        INSERT INTO book_authors (book_id, author_id, position)
        SELECT id, ((id - 1) % ${AUTHOR_COUNT}) + 1, 0 FROM books;

        INSERT INTO book_genres (book_id, genre_id)
        SELECT id, ((id - 1) % 300) + 1 FROM books;

        INSERT INTO book_series (book_id, series_id, series_index, position)
        SELECT id, ((id - 1) % ${SERIES_COUNT}) + 1, (id % 20) + 1, 1 FROM books;

        INSERT INTO book_tags (book_id, tag_id)
        SELECT id, ((id - 1) % ${TAG_COUNT}) + 1 FROM books;

        INSERT INTO book_library_memberships (book_id, library_id, is_primary, added_at)
        SELECT id, library_id, 1, date_added FROM books;

        INSERT INTO book_files (
          book_id, source_id, format, file_path, file_size, is_primary, created_at
        )
        SELECT id, ${sourceId}, 'fb2', printf('benchmark://%07d.fb2', id), 65536 + (id % 1048576), 1, date_added
        FROM books;
      `);
    })();
    db.exec('ANALYZE');
    db.pragma('wal_checkpoint(TRUNCATE)');
  } finally {
    db.pragma(`wal_autocheckpoint = ${previousWalAutocheckpoint}`);
    db.pragma(`synchronous = ${previousSynchronous}`);
    db.pragma(`foreign_keys = ${previousForeignKeys}`);
  }
}

function formatBytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}

function printReport(report: BenchmarkReport): void {
  console.log(`\nCatalog benchmark: ${report.fixture.books.toLocaleString()} books`);
  console.log(`Fixture: ${(report.fixture.setupMs / 1000).toFixed(2)}s, ${formatBytes(report.fixture.databaseBytes)}`);
  console.table(Object.entries(report.timingsMs).map(([name, value]) => ({ name, ...value })));
  console.table(Object.entries(report.oneShotMs).map(([name, ms]) => ({ name, ms })));
  console.log(`RSS: ${formatBytes(report.memory.rssBeforeBytes)} → ${formatBytes(report.memory.rssAfterBytes)} ` +
    `(Δ ${formatBytes(report.memory.rssGrowthBytes)})`);
}

function assertReport(report: BenchmarkReport): void {
  const failures: string[] = [];
  for (const [name, limit] of Object.entries(ASSERT_LIMITS_MS)) {
    const actual = report.oneShotMs[name] ?? report.timingsMs[name]?.p95;
    if (actual == null || actual > limit) {
      failures.push(`${name}: ${actual ?? 'missing'}ms > ${limit}ms`);
    }
  }
  const rssLimit = 384 * 1024 * 1024;
  if (report.memory.rssGrowthBytes > rssLimit) {
    failures.push(`rssGrowth: ${formatBytes(report.memory.rssGrowthBytes)} > ${formatBytes(rssLimit)}`);
  }
  if (failures.length > 0) {
    throw new Error(`Performance thresholds exceeded:\n${failures.map((item) => `- ${item}`).join('\n')}`);
  }
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  const root = mkdtempSync(join(tmpdir(), 'book-lib-catalog-benchmark-'));
  const dataDir = join(root, 'data');
  const databasePath = join(dataDir, 'library.db');
  process.env.DATA_DIR = dataDir;
  process.env.DATABASE_PATH = databasePath;

  let closeDb: (() => void) | undefined;
  try {
    const originalLog = console.log;
    if (options.json) console.log = () => {};
    try {
      await import('./create-db');
    } finally {
      console.log = originalLog;
    }

    const databaseModule = await import('../src/libs/database');
    closeDb = databaseModule.closeDb;
    const db = databaseModule.getDb();
    const { bookService } = await import('../src/services/bookService');
    const { InpxExportRepository } = await import('../src/services/exporters/inpx/repository');

    const setupStartedAt = performance.now();
    populateFixture(db, options.books);
    const setupMs = roundMs(performance.now() - setupStartedAt);
    const rssBefore = process.memoryUsage().rss;
    const primaryLibraryBooks = Math.floor(options.books * PRIMARY_LIBRARY_SHARE);

    const deepYearAnchor = db.prepare(`
      SELECT year, id FROM books
      WHERE library_id = 1 AND deleted_at IS NULL AND year IS NOT NULL
      ORDER BY year DESC, id DESC
      LIMIT 1 OFFSET ?
    `).get(Math.floor(primaryLibraryBooks * 0.75)) as { year: number; id: number };
    const deepTitleAnchor = db.prepare(`
      SELECT title_sort, id FROM books
      WHERE library_id = 1 AND deleted_at IS NULL
      ORDER BY title_sort ASC, id ASC
      LIMIT 1 OFFSET ?
    `).get(Math.floor(primaryLibraryBooks * 0.75)) as { title_sort: string; id: number };

    const repository = new InpxExportRepository(db);
    const snapshot = repository.createSnapshot(1);
    // The first catalog request after a cache expiry must use the compact
    // active-library index instead of scanning the complete books table.
    const coldLibraryCount = measureOnce(() => bookService.findAll({
      libraryId: 1,
      limit: 48,
      sortBy: 'year',
    }));
    const timingsMs: Record<string, TimingSummary> = {
      firstPage: measure(() => bookService.findAll({ libraryId: 1, limit: 48, sortBy: 'year' }), options.samples),
      deepYearCursor: measure(() => bookService.findAll({
        libraryId: 1,
        limit: 48,
        sortBy: 'year',
        cursor: { version: 1, sort: 'year', direction: 'next', values: [deepYearAnchor.year, deepYearAnchor.id] },
      }), options.samples),
      deepTitleCursor: measure(() => bookService.findAll({
        libraryId: 1,
        limit: 48,
        sortBy: 'title',
        cursor: { version: 1, sort: 'title', direction: 'next', values: [deepTitleAnchor.title_sort, deepTitleAnchor.id] },
      }), options.samples),
      exactAuthorFilter: measure(() => bookService.findAll({
        libraryId: 1,
        limit: 48,
        authors: ['Benchmark Author 19999'],
        sortBy: 'year',
      }), options.samples),
      authorAutocomplete: measure(
        () => bookService.searchFilters('authors', 'Author 199', 1, 50),
        options.samples,
      ),
      inpxPage: measure(
        () => repository.listBooksBatch(1, Math.floor(snapshot.maxBookId * 0.7), snapshot.maxBookId, 2_000),
        options.samples,
        1,
      ),
    };
    const oneShotMs = {
      coldLibraryCount,
      filtersMeta: measureOnce(() => bookService._computeFiltersMeta(db, 1)),
    };
    const rssAfter = process.memoryUsage().rss;
    const report: BenchmarkReport = {
      fixture: {
        books: options.books,
        databaseBytes: statSync(databasePath).size,
        setupMs,
      },
      timingsMs,
      oneShotMs,
      memory: {
        rssBeforeBytes: rssBefore,
        rssAfterBytes: rssAfter,
        rssGrowthBytes: Math.max(0, rssAfter - rssBefore),
      },
    };

    if (options.json) console.log(JSON.stringify(report, null, 2));
    else printReport(report);
    if (options.assert) assertReport(report);
  } finally {
    closeDb?.();
    if (options.keep) {
      console.log(`[catalog-benchmark] kept fixture at ${root}`);
    } else {
      const tempBase = resolve(tmpdir());
      const resolvedRoot = resolve(root);
      if (
        resolvedRoot.startsWith(tempBase)
        && resolvedRoot.includes('book-lib-catalog-benchmark-')
      ) {
        rmSync(resolvedRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
