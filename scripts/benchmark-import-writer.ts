/** Reproducible benchmark for the single-writer half of the import pipeline. */
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { performance } from 'perf_hooks';
import type { ImportedBook } from '../src/services/importers/types';

function optionValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function positiveInteger(raw: string | undefined, fallback: number, name: string): number {
  if (raw == null) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  return value;
}

function createBatch(firstIndex: number, size: number): ImportedBook[] {
  return Array.from({ length: size }, (_, offset) => {
    const index = firstIndex + offset;
    const authorIndex = index % 20_000;
    return {
      title: `Benchmark Import Book ${index.toString().padStart(7, '0')}`,
      authors: [`Benchmark Writer Author ${authorIndex.toString().padStart(5, '0')}`],
      year: 1950 + (index % 76),
      language: 'ru',
      series: `Benchmark Writer Series ${(index % 10_000).toString().padStart(5, '0')}`,
      seriesIndex: (index % 20) + 1,
      genres: ['Фэнтези'],
      keywords: [`benchmark-tag-${index % 2_000}`],
      format: 'fb2',
      filePath: `benchmark-import://${index.toString().padStart(7, '0')}.fb2`,
      fileSize: 65_536 + (index % 1_048_576),
      md5: index.toString(16).padStart(32, '0'),
    };
  });
}

async function main(): Promise<void> {
  const totalBooks = positiveInteger(optionValue('--books'), 100_000, '--books');
  const batchSize = positiveInteger(optionValue('--batch-size'), 5_000, '--batch-size');
  const assertThreshold = process.argv.includes('--assert');
  const json = process.argv.includes('--json');
  const keep = process.argv.includes('--keep');
  if (batchSize > 5_000) throw new Error('--batch-size must not exceed 5000');

  const root = mkdtempSync(join(tmpdir(), 'book-lib-import-writer-'));
  process.env.DATA_DIR = join(root, 'data');
  process.env.DATABASE_PATH = join(process.env.DATA_DIR, 'library.db');
  let closeDb: (() => void) | undefined;

  try {
    const originalLog = console.log;
    if (json) console.log = () => {};
    try { await import('./create-db'); } finally { console.log = originalLog; }

    const { getDb, closeDb: close } = await import('../src/libs/database');
    closeDb = close;
    const { sourceService } = await import('../src/services/sourceService');
    const { EnumCache } = await import('../src/services/import/enumCache');
    const { FastDedup } = await import('../src/services/import/fastDedup');
    const { createStatements } = await import('../src/services/import/importStatements');
    const { LibraryRouter } = await import('../src/services/import/libraryRouter');
    const { CategoryCache } = await import('../src/services/import/categoryCache');
    const { SourceLinkWriter } = await import('../src/services/import/sourceLinkWriter');
    const { DupLogger } = await import('../src/services/import/dupLogger');
    const { processImportBatch } = await import('../src/services/import/importBatchProcessor');
    const { flushImportFtsIndex } = await import('../src/services/import/importFtsIndexWriter');
    const { dropImportIndexes, recreateImportIndexes } = await import('../src/services/import/importIndexManager');
    const { optimizeDatabase, checkpointDatabase } = await import('../src/libs/databaseMaintenance');
    const { inspectDatabaseHealth } = await import('../src/libs/databaseHealth');
    const { bookService } = await import('../src/services/bookService');

    const db = getDb();
    const sourceResult = sourceService.create('upload', 'Benchmark writer source', { internal: true });
    if (!sourceResult.source) throw new Error(`Source creation failed: ${sourceResult.errors?.join(', ')}`);
    const source = sourceResult.source;
    const stmts = createStatements(db);
    const enumCache = new EnumCache(db);
    const dedup = new FastDedup(db);
    const libraryRouter = new LibraryRouter(db);
    const categoryCache = new CategoryCache(db);
    const sourceLinkWriter = new SourceLinkWriter(stmts);
    const dupLogger = new DupLogger(join(root, 'duplicates.log'));
    const ftsBuffer: Array<{ id: number; title: string; author: string; series: string }> = [];
    const affectedLibraryIds = new Set<number>();
    const rssBefore = process.memoryUsage().rss;

    const previous = {
      foreignKeys: db.pragma('foreign_keys', { simple: true }) as number,
      synchronous: db.pragma('synchronous', { simple: true }) as number,
      cacheSize: db.pragma('cache_size', { simple: true }) as number,
      walAutocheckpoint: db.pragma('wal_autocheckpoint', { simple: true }) as number,
    };
    let indexesDropped = false;
    const startedAt = performance.now();
    try {
      db.pragma('foreign_keys = OFF');
      db.pragma('synchronous = OFF');
      db.pragma('cache_size = -200000');
      db.pragma('temp_store = MEMORY');
      db.pragma('mmap_size = 1073741824');
      db.pragma('wal_autocheckpoint = 0');
      dropImportIndexes(db, json ? () => {} : console.log);
      indexesDropped = true;

      for (let firstIndex = 1; firstIndex <= totalBooks; firstIndex += batchSize) {
        const books = createBatch(firstIndex, Math.min(batchSize, totalBooks - firstIndex + 1));
        const result = await processImportBatch({
          db,
          source,
          books,
          stmts,
          enumCache,
          dedup,
          dupLogger,
          libraryRouter,
          categoryCache,
          sourceLinkWriter,
          ftsBuffer,
        });
        if (result.errors > 0 || result.added !== books.length) {
          throw new Error(`Batch at ${firstIndex} imported ${result.added}/${books.length} with ${result.errors} errors`);
        }
        for (const libraryId of result.affectedLibraryIds) affectedLibraryIds.add(libraryId);
        await flushImportFtsIndex({ db, ftsBuffer });
      }

      recreateImportIndexes(db, json ? () => {} : console.log);
      indexesDropped = false;
      optimizeDatabase(db, { allTables: true });
      checkpointDatabase(db, 'PASSIVE');
      bookService.recomputeFilterCache(affectedLibraryIds);
    } finally {
      if (indexesDropped) recreateImportIndexes(db, json ? () => {} : console.log);
      dedup.dispose();
      dupLogger.finish();
      db.pragma(`wal_autocheckpoint = ${previous.walAutocheckpoint}`);
      db.pragma(`cache_size = ${previous.cacheSize}`);
      db.pragma(`synchronous = ${previous.synchronous}`);
      db.pragma(`foreign_keys = ${previous.foreignKeys}`);
    }

    const elapsedMs = performance.now() - startedAt;
    const counts = db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM books WHERE deleted_at IS NULL) AS books,
        (SELECT COUNT(*) FROM book_files) AS files,
        (SELECT COUNT(*) FROM books_fts) AS fts
    `).get() as { books: number; files: number; fts: number };
    const healthErrors = inspectDatabaseHealth(db).issues.filter((issue) => issue.severity === 'error');
    if (counts.books !== totalBooks || counts.files !== totalBooks || counts.fts !== totalBooks) {
      throw new Error(`Unexpected counts: ${JSON.stringify(counts)}, expected ${totalBooks}`);
    }
    if (healthErrors.length > 0) {
      throw new Error(`Database health failed: ${healthErrors.map((issue) => issue.message).join('; ')}`);
    }

    const report = {
      books: totalBooks,
      batchSize,
      elapsedMs: Math.round(elapsedMs),
      booksPerSecond: Math.round(totalBooks / (elapsedMs / 1000)),
      rssGrowthMiB: Math.round((Math.max(0, process.memoryUsage().rss - rssBefore) / 1024 / 1024) * 10) / 10,
      affectedLibraries: affectedLibraryIds.size,
      counts,
    };
    if (json) console.log(JSON.stringify(report, null, 2));
    else console.log(`[import-writer-benchmark] ${report.books.toLocaleString()} books in ` +
      `${(report.elapsedMs / 1000).toFixed(2)}s (${report.booksPerSecond.toLocaleString()} books/s), ` +
      `RSS Δ ${report.rssGrowthMiB} MiB`);
    if (assertThreshold && (report.booksPerSecond < 2_000 || report.rssGrowthMiB > 512)) {
      throw new Error(`Import writer threshold failed: ${report.booksPerSecond} books/s, RSS +${report.rssGrowthMiB} MiB`);
    }
  } finally {
    closeDb?.();
    if (keep) {
      console.log(`[import-writer-benchmark] kept fixture at ${root}`);
    } else {
      const base = resolve(tmpdir());
      const target = resolve(root);
      if (target.startsWith(base) && target.includes('book-lib-import-writer-')) {
        rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
