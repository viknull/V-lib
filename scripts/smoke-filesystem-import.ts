/**
 * End-to-end filesystem import smoke test.
 *
 * Prerequisites:
 *   1. Create an empty DB with scripts/create-db.ts.
 *   2. Set DATABASE_PATH, DATA_DIR and BOOKS_ROOT to disposable locations.
 *
 * Example (PowerShell):
 *   $env:BOOKS_ROOT='C:\\books'; pnpm tsx scripts/smoke-filesystem-import.ts
 */

import { existsSync } from 'fs';

function assertSmoke(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`[filesystem-import-smoke] ${message}`);
}

async function waitForTerminalJob(
  getJob: (jobId: number) => { status: string; totalItems?: number } | undefined,
  jobId: number,
  timeoutMs = 5 * 60 * 1000,
): Promise<{ status: string; totalItems?: number }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const job = getJob(jobId);
    if (!job) throw new Error(`[filesystem-import-smoke] job ${jobId} disappeared`);
    if (['completed', 'failed', 'cancelled'].includes(job.status)) return job;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`[filesystem-import-smoke] job ${jobId} did not finish in ${timeoutMs}ms`);
}

async function main(): Promise<void> {
  const booksRoot = process.env.BOOKS_ROOT;
  assertSmoke(booksRoot, 'BOOKS_ROOT is required');
  assertSmoke(existsSync(booksRoot), `BOOKS_ROOT does not exist: ${booksRoot}`);
  assertSmoke(process.env.DATABASE_PATH, 'DATABASE_PATH must point to a disposable test database');
  const requestedLimit = Number(process.env.FILESYSTEM_SMOKE_LIMIT ?? 5);
  assertSmoke(
    Number.isSafeInteger(requestedLimit) && requestedLimit > 0,
    'FILESYSTEM_SMOKE_LIMIT must be a positive integer',
  );

  const { getDb, closeDb } = await import('../src/libs/database');
  const { sourceService } = await import('../src/services/sourceService');
  const { importService } = await import('../src/services/importService');
  const { bookService } = await import('../src/services/bookService');
  const { inspectDatabaseHealth } = await import('../src/libs/databaseHealth');

  const db = getDb();
  try {
    const firstSource = sourceService.create('filesystem', 'Filesystem smoke source', {
      root_path: booksRoot,
      recursive: true,
    });
    assertSmoke(firstSource.source, `source creation failed: ${firstSource.errors?.join(', ')}`);

    const secondSource = sourceService.create('filesystem', 'Competing filesystem smoke source', {
      root_path: booksRoot,
      recursive: true,
    });
    assertSmoke(secondSource.source, `competing source creation failed: ${secondSource.errors?.join(', ')}`);

    const first = importService.startImport(firstSource.source.id, {
      incremental: false,
      // The real catalogue is intentionally sampled: this smoke test validates
      // the complete worker path without turning every local check into a full
      // collection import.
      limit: requestedLimit,
    });
    assertSmoke(!first.conflict, 'first filesystem import did not acquire catalog lease');

    const queuedCompetingJob = sourceService.createJob(secondSource.source.id);
    const competing = importService.startImport(secondSource.source.id, {
      jobId: queuedCompetingJob.id,
      incremental: false,
      limit: requestedLimit,
    });
    assertSmoke(
      competing.conflict && competing.job.id === first.job.id,
      'a second filesystem import bypassed the catalog lease',
    );
    assertSmoke(importService.cancelImport(secondSource.source.id), 'pending import could not be cancelled');
    assertSmoke(
      sourceService.getJob(queuedCompetingJob.id)?.status === 'cancelled',
      'pending import cancellation did not reach a terminal state',
    );

    const finalJob = await waitForTerminalJob(sourceService.getJob, first.job.id);
    assertSmoke(finalJob.status === 'completed', `filesystem import ended as ${finalJob.status}`);
    assertSmoke(
      finalJob.totalItems === requestedLimit,
      `filesystem import did not persist preflight total: ${finalJob.totalItems} instead of ${requestedLimit}`,
    );

    const bookCount = (db.prepare(`SELECT COUNT(*) AS count FROM books WHERE deleted_at IS NULL`).get() as { count: number }).count;
    const fileCount = (db.prepare(`SELECT COUNT(*) AS count FROM book_files`).get() as { count: number }).count;
    const ftsCount = (db.prepare(`SELECT COUNT(*) AS count FROM books_fts`).get() as { count: number }).count;
    const lockCount = (db.prepare(`SELECT COUNT(*) AS count FROM background_locks`).get() as { count: number }).count;

    assertSmoke(bookCount > 0, 'filesystem import did not create books');
    assertSmoke(fileCount >= bookCount, 'filesystem import did not create book files');
    assertSmoke(ftsCount >= bookCount, 'filesystem import did not build the FTS index');
    assertSmoke(lockCount === 0, 'catalog lease was not released after import');
    const health = inspectDatabaseHealth(db);
    const healthErrors = health.issues.filter((issue) => issue.severity === 'error');
    assertSmoke(
      healthErrors.length === 0,
      `post-import database health failed: ${healthErrors.map((issue) => issue.message).join('; ')}`,
    );

    const sample = db.prepare(`SELECT id, title FROM books WHERE deleted_at IS NULL ORDER BY id LIMIT 1`)
      .get() as { id: number; title: string } | undefined;
    assertSmoke(sample, 'filesystem import did not leave a book to update');
    const updated = bookService.update(sample.id, { title: `SmokeToken ${sample.title}` });
    assertSmoke(updated?.title.startsWith('SmokeToken '), 'book update did not persist');
    const ftsMatchCount = (db.prepare(`
      SELECT COUNT(*) AS count
      FROM books_fts
      WHERE books_fts MATCH 'smoketoken*'
    `).get() as { count: number }).count;
    assertSmoke(ftsMatchCount === 1, 'book update did not replace its FTS entry');

    console.log(`[filesystem-import-smoke] ok: ${bookCount} books, ${fileCount} files, ${ftsCount} FTS rows`);
  } finally {
    closeDb();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
