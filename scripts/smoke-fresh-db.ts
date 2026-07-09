import Database from 'better-sqlite3';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { CURRENT_DB_VERSION } from '../src/libs/migrations';

function assertSmoke(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`[fresh-db-smoke] ${message}`);
  }
}

async function smokeRuntimeServices() {
  const { getDb, closeDb } = await import('../src/libs/database');
  const { libraryService } = await import('../src/services/libraryService');
  const { categoryService, CategoryValidationError } = await import('../src/services/categoryService');
  const { scanJobService } = await import('../src/services/scanJobService');
  const { sourceService } = await import('../src/services/sourceService');
  const { inpxScanCompatService } = await import('../src/services/inpxScanCompatService');
  const { inpxSourceCompatService } = await import('../src/services/inpxSourceCompatService');
  const { adminJobService } = await import('../src/services/adminJobService');
  const { deduplicationService } = await import('../src/services/deduplicationService');
  const { progressService } = await import('../src/services/progressService');
  const { readingListService } = await import('../src/services/readingListService');
  const { bookNoteService } = await import('../src/services/bookNoteService');

  const db = getDb();
  try {
    const userVersion = db.pragma('user_version', { simple: true }) as number;
    assertSmoke(
      userVersion === CURRENT_DB_VERSION,
      `runtime user_version=${userVersion}, expected ${CURRENT_DB_VERSION}`
    );

    const integrity = db.pragma('integrity_check', { simple: true }) as string;
    assertSmoke(integrity === 'ok', `integrity_check failed: ${integrity}`);

    const foreignKeyErrors = db.pragma('foreign_key_check') as unknown[];
    assertSmoke(foreignKeyErrors.length === 0, `foreign_key_check failed: ${foreignKeyErrors.length} errors`);

    const smokeLibrary = libraryService.create({
      name: 'Smoke Library',
      slug: 'smoke-library',
      icon: 'S',
    });
    assertSmoke(smokeLibrary.slug === 'smoke-library', 'libraryService did not create library');

    const updatedLibrary = libraryService.updateBySlug(smokeLibrary.slug, {
      description: 'Smoke description',
      sortOrder: 999,
    });
    assertSmoke(updatedLibrary?.description === 'Smoke description', 'libraryService update failed');

    const rootCategory = categoryService.create({
      libraryId: smokeLibrary.id,
      name: 'Smoke Root',
      slug: 'smoke-root',
    });
    const childCategory = categoryService.create({
      libraryId: smokeLibrary.id,
      parentId: rootCategory.id,
      name: 'Smoke Child',
      slug: 'smoke-child',
    });
    const categoryTree = categoryService.findByLibrary(smokeLibrary.id, true);
    assertSmoke(categoryTree.length === 1, 'categoryService tree root count is wrong');
    assertSmoke(categoryTree[0].children?.[0]?.id === childCategory.id, 'categoryService tree child was not linked');

    let cycleRejected = false;
    try {
      categoryService.update(rootCategory.id, { parentId: childCategory.id });
    } catch (error) {
      cycleRejected = error instanceof CategoryValidationError;
    }
    assertSmoke(cycleRejected, 'categoryService allowed a cyclic parent relation');

    const inpxSmokeDir = join(process.env.DATA_DIR!, 'smoke-inpx');
    const inpxFile = join(inpxSmokeDir, 'smoke.inpx');
    const archivesPath = join(inpxSmokeDir, 'archives');
    mkdirSync(archivesPath, { recursive: true });
    writeFileSync(inpxFile, '');

    const legacyInpxSource = inpxSourceCompatService.createSource(
      smokeLibrary.id,
      'Smoke INPX',
      inpxFile,
      archivesPath
    );
    assertSmoke(legacyInpxSource.libraryId === smokeLibrary.id, 'INPX compat source lost library_id');
    assertSmoke(
      inpxSourceCompatService.getSourcesByLibrary(smokeLibrary.id).some((source) => source.id === legacyInpxSource.id),
      'INPX compat source was not listed by library'
    );
    assertSmoke(
      sourceService.findById(legacyInpxSource.id)?.type === 'inpx',
      'INPX compat source was not created in sources'
    );
    assertSmoke(inpxScanCompatService.hasSources(smokeLibrary.id), 'INPX scan compat did not see source');

    const inpxImportJob = sourceService.createJob(legacyInpxSource.id);
    sourceService.updateJob(inpxImportJob.id, {
      status: 'running',
      processedItems: 1,
      totalItems: 3,
      currentStage: 'Smoke INPX import',
      startedAt: Math.floor(Date.now() / 1000),
    });
    const inpxScanJob = inpxScanCompatService.findRunning(smokeLibrary.id);
    assertSmoke(inpxScanJob?.id === inpxImportJob.id, 'INPX scan compat did not map running import job');
    assertSmoke(inpxScanJob.totalFiles === 3, 'INPX scan compat did not map totalItems');
    assertSmoke(inpxScanJob.processedFiles === 1, 'INPX scan compat did not map processedItems');

    const legacyInpxTable = db.prepare(`
      SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'inpx_sources'
    `).get();
    assertSmoke(!legacyInpxTable, 'fresh schema still creates legacy inpx_sources');
    assertSmoke(
      inpxSourceCompatService.deleteSource(legacyInpxSource.id).removed === 0,
      'INPX compat empty source delete returned removed books'
    );
    assertSmoke(!sourceService.findById(legacyInpxSource.id), 'INPX compat source was not deleted from sources');

    const scanJob = scanJobService.createRunning(smokeLibrary.id);
    assertSmoke(scanJob.status === 'running', 'scanJobService did not create a running job');
    assertSmoke(scanJobService.findRunning(smokeLibrary.id)?.id === scanJob.id, 'scanJobService did not find running job');
    scanJobService.updateProgress(scanJob.id, 2, {
      added: 1,
      updated: 1,
      errors: 0,
    });
    const progressScanJob = scanJobService.getLatest(smokeLibrary.id);
    assertSmoke(progressScanJob?.added === 1, 'scanJobService did not persist progress result');

    scanJobService.markFailed(scanJob.id, 'smoke failure');
    const failedScanJob = scanJobService.getLatest(smokeLibrary.id);
    assertSmoke(failedScanJob?.status === 'failed', 'scanJobService did not mark job failed');
    assertSmoke(failedScanJob.errorLog[0] === 'smoke failure', 'scanJobService did not persist error log');

    const createdSource = sourceService.create('upload', 'Smoke uploads', { internal: true });
    assertSmoke(createdSource.source, `sourceService.create failed: ${createdSource.errors?.join(', ')}`);

    const sourceId = createdSource.source.id;
    const importJob = sourceService.createJob(sourceId);
    sourceService.updateJob(importJob.id, {
      status: 'running',
      processedItems: 1,
      totalItems: 2,
      errorLog: 'temporary',
      currentStage: 'Smoke stage',
      startedAt: Math.floor(Date.now() / 1000),
    });
    sourceService.updateJob(importJob.id, { errorLog: null, currentStage: null });

    const updatedImportJob = sourceService.getJob(importJob.id);
    assertSmoke(updatedImportJob?.status === 'running', 'sourceService import job status was not persisted');
    assertSmoke(updatedImportJob.errorLog === null, 'sourceService import job errorLog was not cleared');
    assertSmoke(updatedImportJob.currentStage == null, 'sourceService import job currentStage was not cleared');

    const adminJob = adminJobService.createJob('inpx_export', {
      outputDir: 'tmp/smoke',
      batchSize: 1,
      sourceLib: 'smoke',
      includeFiles: false,
      includeCovers: false,
      includeAnnotations: false,
    });
    adminJobService.updateJob(adminJob.id, {
      status: 'running',
      processedItems: 1,
      totalItems: 1,
      currentStage: 'Smoke export',
    });

    assertSmoke(adminJobService.cancelJob(adminJob.id), 'adminJobService.cancelJob returned false');
    const cancelledAdminJob = adminJobService.getJob(adminJob.id);
    assertSmoke(cancelledAdminJob?.status === 'cancelling', 'admin job was not marked cancelling');

    const now = Math.floor(Date.now() / 1000);
    const keepId = db.prepare(`
      INSERT INTO books (title, author, date_added, library_id, primary_source_id, title_sort, author_sort)
      VALUES (?, ?, ?, 1, ?, ?, ?)
    `).run('Smoke Book', 'Author A', now, sourceId, 'smoke book', 'author a').lastInsertRowid as number;
    const mergeId = db.prepare(`
      INSERT INTO books (title, author, date_added, library_id, primary_source_id, title_sort, author_sort)
      VALUES (?, ?, ?, 1, ?, ?, ?)
    `).run('Smoke Book Copy', 'Author B', now, sourceId, 'smoke book copy', 'author b').lastInsertRowid as number;

    db.prepare(`
      INSERT INTO book_source_filesystem (book_id, source_id, cover_filename)
      VALUES (?, ?, ?)
    `).run(keepId, sourceId, 'keep.jpg');
    db.prepare(`
      INSERT INTO book_source_filesystem (book_id, source_id, cover_filename)
      VALUES (?, ?, ?)
    `).run(mergeId, sourceId, 'merge.jpg');
    db.prepare(`
      INSERT INTO book_files (book_id, source_id, format, file_path, file_size, is_primary, created_at)
      VALUES (?, ?, 'epub', ?, 100, 1, ?)
    `).run(mergeId, sourceId, `smoke://${mergeId}.epub`, now);
    db.prepare(`
      INSERT INTO user_reading_list (user_id, book_id, status, created_at, updated_at)
      VALUES (1, ?, 'reading', ?, ?)
    `).run(mergeId, now, now);

    const mergeResult = deduplicationService.mergeBooks(keepId, mergeId);
    assertSmoke(mergeResult.filesMoved === 1, 'dedup merge did not move book file');

    const mergeDeletedAt = (db.prepare(`
      SELECT deleted_at FROM books WHERE id = ?
    `).get(mergeId) as { deleted_at: number | null }).deleted_at;
    assertSmoke(mergeDeletedAt != null, 'dedup merge did not soft-delete merged book');

    const staleFilesystemLinks = (db.prepare(`
      SELECT COUNT(*) AS c FROM book_source_filesystem WHERE book_id = ?
    `).get(mergeId) as { c: number }).c;
    assertSmoke(staleFilesystemLinks === 0, 'dedup merge left stale filesystem source links');

    const keepFilesystemLinks = (db.prepare(`
      SELECT COUNT(*) AS c FROM book_source_filesystem WHERE book_id = ?
    `).get(keepId) as { c: number }).c;
    assertSmoke(keepFilesystemLinks === 1, 'dedup merge duplicated filesystem source links');

    const movedFiles = (db.prepare(`
      SELECT COUNT(*) AS c FROM book_files WHERE book_id = ?
    `).get(keepId) as { c: number }).c;
    assertSmoke(movedFiles === 1, 'dedup merge file reassignment was not persisted');

    const movedReadingList = (db.prepare(`
      SELECT COUNT(*) AS c FROM user_reading_list WHERE book_id = ?
    `).get(keepId) as { c: number }).c;
    assertSmoke(movedReadingList === 1, 'dedup merge did not move reading-list row');

    const progressBookId = db.prepare(`
      INSERT INTO books (title, author, date_added, library_id, primary_source_id, title_sort, author_sort)
      VALUES (?, ?, ?, 1, ?, ?, ?)
    `).run('Smoke Progress', 'Author C', now, sourceId, 'smoke progress', 'author c').lastInsertRowid as number;

    assertSmoke(
      readingListService.upsertStatus(1, progressBookId, 'want_to_read'),
      'readingListService did not upsert status'
    );
    assertSmoke(
      readingListService.findStatus(1, progressBookId) === 'want_to_read',
      'readingListService did not return saved status'
    );

    progressService.saveProgress({
      userId: 1,
      bookId: progressBookId,
      fraction: 0.5,
      sectionIndex: 2,
    });
    const savedProgress = progressService.getProgress(1, progressBookId);
    assertSmoke(savedProgress?.fraction === 0.5, 'progressService did not save fraction');
    assertSmoke(savedProgress.isCompleted === false, 'progressService created incorrect completion state');
    assertSmoke(
      readingListService.findStatus(1, progressBookId) === 'reading',
      'progressService did not promote want_to_read to reading'
    );

    progressService.saveProgress({
      userId: 1,
      bookId: progressBookId,
      fraction: 0.75,
      sectionIndex: 3,
    });
    const updatedProgress = progressService.getProgress(1, progressBookId);
    assertSmoke(updatedProgress?.isCompleted === false, 'progressService reset completion incorrectly');

    progressService.markAsCompleted(1, progressBookId);
    const completedProgress = progressService.getProgress(1, progressBookId);
    assertSmoke(completedProgress?.isCompleted === true, 'progressService did not mark completed');

    progressService.saveProgress({
      userId: 1,
      bookId: progressBookId,
      fraction: 0.9,
    });
    const stillCompletedProgress = progressService.getProgress(1, progressBookId);
    assertSmoke(stillCompletedProgress?.isCompleted === true, 'progressService cleared completion on partial update');

    const readingListPage = readingListService.list({ userId: 1, status: 'reading', limit: 10 });
    assertSmoke(
      readingListPage.books.some((book) => book.id === progressBookId && book.readingProgress),
      'readingListService list did not include progress data'
    );

    const bookmark = bookNoteService.createBookmark({
      userId: 1,
      bookId: progressBookId,
      locationCfi: 'epubcfi(/6/2)',
      sectionId: 1,
      label: 'Smoke bookmark',
    });
    assertSmoke(
      bookNoteService.listBookmarks(1, progressBookId).some((item) => item.id === bookmark.id),
      'bookNoteService did not create bookmark'
    );
    assertSmoke(
      bookNoteService.deleteBookmark(1, progressBookId, bookmark.id!),
      'bookNoteService did not delete bookmark'
    );

    const annotation = bookNoteService.createAnnotation({
      userId: 1,
      bookId: progressBookId,
      type: 'annotation',
      locationCfi: 'epubcfi(/6/4)',
      sectionId: 2,
      text: 'Smoke text',
      note: 'Initial note',
      style: 'highlight',
      color: 'yellow',
    });
    assertSmoke(
      bookNoteService.updateAnnotation(1, progressBookId, annotation.id!, { note: 'Updated note' }),
      'bookNoteService did not update annotation'
    );
    assertSmoke(
      bookNoteService.getAnnotation(1, progressBookId, annotation.id!)?.note === 'Updated note',
      'bookNoteService did not persist annotation update'
    );
    assertSmoke(
      bookNoteService.deleteAnnotation(1, progressBookId, annotation.id!),
      'bookNoteService did not soft-delete annotation'
    );
    assertSmoke(
      !bookNoteService.getAnnotation(1, progressBookId, annotation.id!),
      'bookNoteService returned deleted annotation'
    );
  } finally {
    closeDb();
  }
}

async function main() {
  const tempRoot = mkdtempSync(join(tmpdir(), 'book-lib-fresh-db-'));
  const dataDir = join(tempRoot, 'data');
  const dbPath = join(dataDir, 'library.db');

  process.env.DATA_DIR = dataDir;
  process.env.DATABASE_PATH = dbPath;

  try {
    await import('./create-db');

    const db = new Database(dbPath, { readonly: true });
    try {
      const userVersion = db.pragma('user_version', { simple: true }) as number;
      assertSmoke(
        userVersion === CURRENT_DB_VERSION,
        `user_version=${userVersion}, expected ${CURRENT_DB_VERSION}`
      );

      const requiredTables = [
        'users',
        'user_settings',
        'reader_settings',
        'libraries',
        'categories',
        'sources',
        'books',
        'book_files',
        'book_source_filesystem',
        'book_source_inpx',
        'import_jobs',
        'admin_jobs',
        'inpx_inp_cache',
        'enum_inpx_folders',
        'books_fts',
        'library_filter_cache',
      ];

      for (const table of requiredTables) {
        const row = db.prepare(
          `SELECT name FROM sqlite_master WHERE name = ? AND type IN ('table', 'virtual table')`
        ).get(table);
        assertSmoke(row, `missing table: ${table}`);
      }

      const libraryType = db.prepare(`PRAGMA table_info(libraries)`).all()
        .some((column: any) => column.name === 'type');
      assertSmoke(!libraryType, 'fresh schema still creates legacy libraries.type');

      const counts = {
        users: (db.prepare(`SELECT COUNT(*) AS c FROM users`).get() as { c: number }).c,
        libraries: (db.prepare(`SELECT COUNT(*) AS c FROM libraries`).get() as { c: number }).c,
        categories: (db.prepare(`SELECT COUNT(*) AS c FROM categories`).get() as { c: number }).c,
      };

      assertSmoke(counts.users >= 1, 'users seed is empty');
      assertSmoke(counts.libraries >= 1, 'libraries seed is empty');
      assertSmoke(counts.categories >= 1, 'categories seed is empty');

      console.log('[fresh-db-smoke] ok');
    } finally {
      db.close();
    }

    await smokeRuntimeServices();
    console.log('[fresh-db-smoke] services ok');
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
