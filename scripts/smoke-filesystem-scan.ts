/** End-to-end smoke for the isolated filesystem scan worker. */
import { existsSync } from 'fs';

function assertSmoke(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`[filesystem-scan-smoke] ${message}`);
}

async function main(): Promise<void> {
  const booksRoot = process.env.BOOKS_ROOT;
  assertSmoke(booksRoot, 'BOOKS_ROOT is required');
  assertSmoke(existsSync(booksRoot), `BOOKS_ROOT does not exist: ${booksRoot}`);
  assertSmoke(process.env.DATABASE_PATH, 'DATABASE_PATH must point to a disposable test database');

  const { closeDb, getDb } = await import('../src/libs/database');
  const { libraryService } = await import('../src/services/libraryService');
  const { scanJobService } = await import('../src/services/scanJobService');
  const { startFilesystemScanWorker } = await import('../src/services/filesystemScanService');

  const db = getDb();
  try {
    const library = libraryService.create({
      name: 'Filesystem scan smoke',
      slug: `filesystem-scan-smoke-${Date.now()}`,
      icon: 'S',
    });
    const job = scanJobService.createRunning(library.id);
    const started = startFilesystemScanWorker({
      jobId: job.id,
      libraryId: library.id,
      rootAbsPath: booksRoot,
    });
    if (!started.started) {
      throw new Error(`[filesystem-scan-smoke] scan did not start; holder=${started.holderOwner}`);
    }

    const deadline = Date.now() + 5 * 60 * 1000;
    let finalJob = scanJobService.getById(job.id);
    while (finalJob && !['completed', 'failed', 'cancelled'].includes(finalJob.status) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      finalJob = scanJobService.getById(job.id);
    }

    assertSmoke(finalJob, 'scan job disappeared');
    assertSmoke(finalJob.status === 'completed', `scan ended as ${finalJob.status}: ${finalJob.errorLog.join('; ')}`);
    const bookCount = (db.prepare(`
      SELECT COUNT(*) AS count FROM books WHERE library_id = ? AND deleted_at IS NULL
    `).get(library.id) as { count: number }).count;
    const lockCount = (db.prepare(`SELECT COUNT(*) AS count FROM background_locks`).get() as { count: number }).count;
    assertSmoke(bookCount > 0, 'scan worker did not import a book');
    assertSmoke(lockCount === 0, 'scan worker did not release the catalog lease');
    console.log(`[filesystem-scan-smoke] ok: ${bookCount} books, ${finalJob.processedFiles} files`);
  } finally {
    closeDb();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
