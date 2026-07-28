import Database from 'better-sqlite3';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { CURRENT_DB_VERSION } from '../src/libs/migrations';

function assertSmoke(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`[fresh-db-smoke] ${message}`);
  }
}

async function smokeRuntimeServices() {
  const { normalizeReviewText } = await import('../src/utils/reviewText');
  const { getDb, closeDb } = await import('../src/libs/database');
  const { libraryService } = await import('../src/services/libraryService');
  const { categoryService, CategoryValidationError } = await import('../src/services/categoryService');
  const { scanJobService } = await import('../src/services/scanJobService');
  const { sourceService } = await import('../src/services/sourceService');
  const { inpxScanCompatService } = await import('../src/services/inpxScanCompatService');
  const { inpxSourceCompatService } = await import('../src/services/inpxSourceCompatService');
  const { adminJobService } = await import('../src/services/adminJobService');
  const { adminStorageService } = await import('../src/services/adminStorageService');
  const { deduplicationService } = await import('../src/services/deduplicationService');
  const { duplicateReviewService } = await import('../src/services/duplicateReviewService');
  const { duplicateReviewAutoApplyJobService } = await import('../src/services/duplicateReviewAutoApplyJobService');
  const { EnumCache } = await import('../src/services/import/enumCache');
  const { FastDedup } = await import('../src/services/import/fastDedup');
  const {
    makeFilesystemWorkKey,
    filesystemWorkKeyFromVirtualPath,
  } = await import('../src/services/import/filesystemWorkKey');
  const { classifyFilesystemCandidate } = await import('../src/services/importers/filesystemFileClassifier');
  const { BookImportWriter } = await import('../src/services/import/bookImportWriter');
  const { createStatements } = await import('../src/services/import/importStatements');
  const { SourceLinkWriter } = await import('../src/services/import/sourceLinkWriter');
  const { LibraryRouter, hasPeriodicalIssueHint } = await import('../src/services/import/libraryRouter');
  const { CategoryCache } = await import('../src/services/import/categoryCache');
  const { progressService } = await import('../src/services/progressService');
  const { readingListService } = await import('../src/services/readingListService');
  const { bookNoteService } = await import('../src/services/bookNoteService');
  const { bookService } = await import('../src/services/bookService');
  const {
    BookMutationValidationError,
    parseBookEditorMutation,
  } = await import('../src/services/books/bookMutationInput');
  const { bookFileService } = await import('../src/services/bookFileService');
  const { folderService } = await import('../src/services/folderService');
  const { decodeBookListCursor } = await import('../src/services/books/bookListCursor');
  const { BOOK_LIST_SORTS } = await import('../src/services/books/bookListSort');
  const { runScan } = await import('../src/services/scanService');
  const { cleanupCatalogDbImport } = await import('../src/services/import/catalogDbCleanup');
  const { runMigrations } = await import('../src/libs/migrations');
  const { inspectDatabaseHealth } = await import('../src/libs/databaseHealth');
  const {
    acquireCatalogWriteLease,
    filesystemScanLeaseOwner,
    releaseCatalogWriteLease,
  } = await import('../src/services/import/catalogWriteLock');

  const db = getDb();
  try {
    assertSmoke(
      normalizeReviewText('Первая</br>Вторая<br />Третья\r\nЧетвёртая')
        === 'Первая\nВторая\nТретья\nЧетвёртая',
      'review text normalization did not convert HTML line breaks',
    );

    const userVersion = db.pragma('user_version', { simple: true }) as number;
    assertSmoke(
      userVersion === CURRENT_DB_VERSION,
      `runtime user_version=${userVersion}, expected ${CURRENT_DB_VERSION}`
    );

    const integrity = db.pragma('integrity_check', { simple: true }) as string;
    assertSmoke(integrity === 'ok', `integrity_check failed: ${integrity}`);

    const ftsCount = (db.prepare(`SELECT COUNT(*) AS c FROM books_fts`).get() as { c: number }).c;
    assertSmoke(ftsCount === 0, `fresh books_fts count is ${ftsCount}, expected 0`);

    // Exercise recent migrations as an actual upgrade path, rather
    // than validating only the schema produced by create-db.ts.
    db.prepare(`
      INSERT INTO books (title, author, date_added, library_id, title_sort, author_sort)
      VALUES ('Migration Smoke Book', 'Smoke Author', unixepoch(), 1, 'migration smoke book', 'smoke author')
    `).run();
    db.prepare(`UPDATE books SET isbn = '0-306-40615-2' WHERE title = 'Migration Smoke Book'`).run();
    db.exec(`DROP INDEX IF EXISTS idx_background_locks_expires`);
    db.exec(`DROP INDEX IF EXISTS idx_admin_jobs_one_active_inpx_export`);
    db.exec(`DROP TABLE background_locks`);
    db.exec(`DROP TABLE books_fts`);
    db.exec(`
      CREATE VIRTUAL TABLE books_fts USING fts5(
        title,
        author_text,
        series_text,
        content='books',
        content_rowid='id',
        tokenize='unicode61 remove_diacritics 2'
      )
    `);
    db.exec(`DROP TABLE inpx_inp_cache`);
    db.exec(`
      CREATE TABLE inpx_inp_cache (
        id               INTEGER PRIMARY KEY AUTOINCREMENT,
        source_id        INTEGER NOT NULL,
        inp_filename     TEXT NOT NULL,
        content_hash     TEXT NOT NULL,
        book_count       INTEGER DEFAULT 0,
        last_imported_at TEXT,
        UNIQUE(source_id, inp_filename),
        FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
      )
    `);
    db.exec(`CREATE INDEX idx_inpx_inp_cache_source_id ON inpx_inp_cache(source_id)`);
    db.exec(`ALTER TABLE book_source_inpx DROP COLUMN record_hash`);
    db.pragma('user_version = 9');
    runMigrations(db);

    const upgradedVersion = db.pragma('user_version', { simple: true }) as number;
    assertSmoke(upgradedVersion === CURRENT_DB_VERSION, `upgrade ended at v${upgradedVersion}`);
    assertSmoke(
      db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_bsi_identity_lookup'`).get(),
      'v12 did not create the INPX identity lookup index',
    );
    assertSmoke(
      db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_admin_jobs_one_active_inpx_export'`).get(),
      'v13 did not create the active INPX export guard',
    );
    assertSmoke(
      db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_admin_jobs_one_active_duplicate_review_auto'`).get(),
      'v30 did not create the active duplicate-review batch guard',
    );
    assertSmoke(
      db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_drc_auto_ready_priority'`).get(),
      'v31 did not create the automatic-review priority index',
    );
    assertSmoke(
      db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_drc_confident_priority'`).get(),
      'v32 did not create the high-confidence review priority index',
    );
    assertSmoke(
      (db.prepare(`PRAGMA table_info(books)`).all() as Array<{ name: string }>).some(column => column.name === 'isbn_key')
        && (db.prepare(`SELECT isbn_key FROM books WHERE title = 'Migration Smoke Book'`).pluck().get() === '9780306406157')
        && db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_books_active_isbn_key'`).get(),
      'v33 did not backfill the canonical ISBN key and its lookup index',
    );
    const migratedFtsRows = (db.prepare(`
      SELECT COUNT(*) AS c FROM books_fts WHERE books_fts MATCH 'migration*'
    `).get() as { c: number }).c;
    assertSmoke(migratedFtsRows === 1, 'v11 did not rebuild FTS from existing books');

    const yearIndexColumns = (db.prepare(`PRAGMA index_xinfo('idx_books_lib_year')`).all() as Array<{
      name: string | null;
      desc: number;
      key: number;
    }>).filter((column) => column.key === 1);
    assertSmoke(
      yearIndexColumns.map((column) => `${column.name}:${column.desc}`).join(',') === 'library_id:0,year:1,id:1',
      `v14 created an unexpected year index: ${JSON.stringify(yearIndexColumns)}`,
    );
    assertSmoke(
      !db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_books_lib_author'`).get(),
      'v14 left an obsolete raw-author index behind',
    );
    const inpxCacheColumns = new Set(
      (db.prepare(`PRAGMA table_info(inpx_inp_cache)`).all() as { name: string }[])
        .map((column) => column.name),
    );
    for (const column of ['entry_path', 'entry_crc32', 'uncompressed_size', 'pipeline_version', 'last_job_id']) {
      assertSmoke(inpxCacheColumns.has(column), `v16 did not add inpx_inp_cache.${column}`);
    }
    assertSmoke(
      (db.prepare(`PRAGMA table_info(book_source_inpx)`).all() as { name: string }[])
        .some((column) => column.name === 'record_hash'),
      'v17 did not add book_source_inpx.record_hash',
    );
    assertSmoke(
      (db.prepare(`PRAGMA table_info(import_jobs)`).all() as { name: string }[])
        .some((column) => column.name === 'removed'),
      'v27 did not add import_jobs.removed',
    );

    const health = inspectDatabaseHealth(db);
    const healthErrors = health.issues.filter((issue) => issue.severity === 'error');
    assertSmoke(
      healthErrors.length === 0,
      `database health errors after upgrade: ${JSON.stringify(healthErrors)}`,
    );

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

    const parsedEditorMutation = parseBookEditorMutation({
      title: 'Нормализованное название.pdf',
      author: '  Редакторский   Автор  ',
      language: '한국어',
      isbn: '978-3-16-148410-0',
      seriesList: [
        { name: '', position: 0 },
        { name: '  Проверочная серия  ', index: 2, position: 0 },
      ],
      libraryId: smokeLibrary.id,
      categoryIds: [rootCategory.id, rootCategory.id],
    });
    assertSmoke(
      parsedEditorMutation.updates.title === 'Нормализованное название'
        && parsedEditorMutation.updates.author === 'Редакторский Автор'
        && parsedEditorMutation.updates.authors?.[0] === 'Редакторский Автор'
        && parsedEditorMutation.updates.language === 'ko'
        && parsedEditorMutation.updates.isbn === '9783161484100'
        && parsedEditorMutation.updates.seriesList?.length === 1
        && parsedEditorMutation.updates.seriesList[0].position === 1
        && parsedEditorMutation.categoryIds?.length === 1,
      'book editor mutation parser did not normalize metadata and organization fields',
    );
    let invalidEditorInputRejected = false;
    try {
      parseBookEditorMutation({ dataQuality: 100, isbn: '9783161484101' });
    } catch (error) {
      invalidEditorInputRejected = error instanceof BookMutationValidationError;
    }
    assertSmoke(invalidEditorInputRejected, 'book editor parser accepted unsupported or invalid fields');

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

    // Filesystem scans must persist file records (including mtime and hash),
    // work without materializing a JS-wide path set, and soft-delete a file
    // that disappears on a later scan.
    const scannedLibrary = libraryService.create({
      name: 'Smoke scanned library', slug: 'smoke-scanned-library', sortOrder: 998,
    });
    const scanRoot = join(process.env.DATA_DIR!, 'smoke-scan-root');
    const scannedFilePath = join(scanRoot, 'Scanned book.txt');
    mkdirSync(scanRoot, { recursive: true });
    writeFileSync(scannedFilePath, 'Smoke scanner content');
    const firstScanJob = scanJobService.createRunning(scannedLibrary.id);
    await runScan(firstScanJob.id, scannedLibrary.id, scanRoot);

    const firstScanResult = scanJobService.getLatest(scannedLibrary.id);
    assertSmoke(firstScanResult?.status === 'completed' && firstScanResult.totalFiles === 1,
      'filesystem scan did not complete with the discovered file count');
    const scannedFile = bookFileService.findByPath(scannedFilePath);
    assertSmoke(scannedFile, 'filesystem scan did not create a file record');
    assertSmoke(scannedFile.isPrimary && !!scannedFile.md5 && scannedFile.fileMtime != null,
      'filesystem scan did not persist primary file metadata');
    assertSmoke(bookService.findById(scannedFile.bookId)?.libraryId === scannedLibrary.id,
      'filesystem scan did not assign the book to its library');
    const attachedScanStage = (db.pragma('database_list') as { name: string }[])
      .some((database) => database.name === `scan_stage_${firstScanJob.id}`);
    assertSmoke(!attachedScanStage, 'filesystem scan did not detach its staging database');

    rmSync(scannedFilePath);
    const removalScanJob = scanJobService.createRunning(scannedLibrary.id);
    await runScan(removalScanJob.id, scannedLibrary.id, scanRoot);
    assertSmoke(!bookService.findById(scannedFile.bookId),
      'filesystem scan did not soft-delete a missing file');

    writeFileSync(scannedFilePath, 'Smoke scanner content');
    const restoreScanJob = scanJobService.createRunning(scannedLibrary.id);
    await runScan(restoreScanJob.id, scannedLibrary.id, scanRoot);
    assertSmoke(bookService.findById(scannedFile.bookId)?.id === scannedFile.bookId,
      'filesystem scan did not restore a file that reappeared');

    // Catalog DB cleanup runs after imports have disabled foreign keys. Cover
    // both file decisions and explicit relation cleanup without loading all
    // source paths into JavaScript arrays.
    const catalogCleanupSource = sourceService.create('upload', 'Catalog cleanup smoke source', { internal: true });
    assertSmoke(catalogCleanupSource.source, 'could not create catalog cleanup smoke source');
    const catalogSourceId = catalogCleanupSource.source.id;
    const catalogPrefix = `catalog_db://${catalogSourceId}/`;
    const catalogBooksRoot = join(process.env.DATA_DIR!, 'catalog-cleanup-books');
    mkdirSync(catalogBooksRoot, { recursive: true });
    const previousForeignKeys = db.pragma('foreign_keys', { simple: true }) as number;
    db.pragma('foreign_keys = OFF');
    const addCatalogFile = (bookId: number, filePath: string, isPrimary: boolean) => {
      bookFileService.create({
        bookId,
        sourceId: catalogSourceId,
        format: 'fb2',
        filePath,
        fileSize: 1,
        md5: null,
        fileMtime: null,
        isPrimary,
      });
    };
    const noFileCatalogBook = bookService.create({
      title: 'Catalog cleanup no-file',
      authors: ['Catalog cleanup author'],
      libraryId: 1,
      primarySourceId: catalogSourceId,
    });
    addCatalogFile(noFileCatalogBook.id!, catalogPrefix, true);
    const noFileCleanup = cleanupCatalogDbImport({
      db,
      sourceId: catalogSourceId,
      booksPath: catalogBooksRoot,
      setStage: () => {},
      logStage: () => {},
    });
    assertSmoke(noFileCleanup.removedBooks === 1 && noFileCleanup.removedFiles === 0,
      'catalog cleanup did not report removed no-file card');
    assertSmoke(!bookService.findById(noFileCatalogBook.id!), 'catalog cleanup did not delete a no-file book');
    assertSmoke(
      (db.prepare(`SELECT COUNT(*) AS c FROM book_authors WHERE book_id = ?`).get(noFileCatalogBook.id!) as { c: number }).c === 0,
      'catalog cleanup left relations while foreign keys are disabled',
    );
    assertSmoke(
      (db.prepare(`SELECT COUNT(*) AS c FROM books_fts WHERE rowid = ?`).get(noFileCatalogBook.id!) as { c: number }).c === 0,
      'catalog cleanup left a stale FTS row',
    );

    const emptyWithOther = bookService.create({
      title: 'Catalog cleanup empty with other', libraryId: 1, primarySourceId: catalogSourceId,
    });
    addCatalogFile(emptyWithOther.id!, catalogPrefix, true);
    addCatalogFile(emptyWithOther.id!, 'manual://catalog-cleanup/empty-with-other.fb2', false);
    const missingOnlyCatalogBook = bookService.create({
      title: 'Catalog cleanup missing only', libraryId: 1, primarySourceId: catalogSourceId,
    });
    addCatalogFile(missingOnlyCatalogBook.id!, `${catalogPrefix}missing-only.fb2`, true);
    const missingWithOther = bookService.create({
      title: 'Catalog cleanup missing with other', libraryId: 1, primarySourceId: catalogSourceId,
    });
    addCatalogFile(missingWithOther.id!, `${catalogPrefix}missing-with-other.fb2`, true);
    addCatalogFile(missingWithOther.id!, 'manual://catalog-cleanup/missing-with-other.fb2', false);
    const presentCatalogBook = bookService.create({
      title: 'Catalog cleanup present', libraryId: 1, primarySourceId: catalogSourceId,
    });
    writeFileSync(join(catalogBooksRoot, 'present.fb2'), '<FictionBook/>');
    addCatalogFile(presentCatalogBook.id!, `${catalogPrefix}present.fb2`, true);
    const orphanCatalogBook = bookService.create({
      title: 'Catalog cleanup orphan', libraryId: 1, primarySourceId: catalogSourceId,
    });

    const missingFileCleanup = cleanupCatalogDbImport({
      db,
      sourceId: catalogSourceId,
      booksPath: catalogBooksRoot,
      setStage: () => {},
      logStage: () => {},
    });
    assertSmoke(missingFileCleanup.removedBooks === 2 && missingFileCleanup.removedFiles === 2,
      'catalog cleanup did not report detached and deleted missing-file records');
    db.pragma(`foreign_keys = ${previousForeignKeys}`);
    assertSmoke(bookService.findById(emptyWithOther.id!)?.id === emptyWithOther.id!,
      'catalog cleanup deleted a book that has another file');
    assertSmoke(!bookFileService.findByPath(catalogPrefix),
      'catalog cleanup left an empty virtual file entry');
    assertSmoke(!bookService.findById(missingOnlyCatalogBook.id!),
      'catalog cleanup did not delete a missing-file book');
    assertSmoke(bookService.findById(missingWithOther.id!)?.id === missingWithOther.id!,
      'catalog cleanup deleted a book that has a non-catalog file');
    assertSmoke(!bookFileService.findByPath(`${catalogPrefix}missing-with-other.fb2`),
      'catalog cleanup did not delete a missing virtual file entry');
    assertSmoke(bookService.findById(presentCatalogBook.id!)?.id === presentCatalogBook.id!,
      'catalog cleanup deleted a present file');
    assertSmoke(!bookService.findById(orphanCatalogBook.id!),
      'catalog cleanup did not delete an orphan primary-source book');

    const createdSource = sourceService.create('upload', 'Smoke uploads', { internal: true });
    assertSmoke(createdSource.source, `sourceService.create failed: ${createdSource.errors?.join(', ')}`);

    const sourceId = createdSource.source.id;
    const routeSmoke = new LibraryRouter(db);
    const periodicalsId = (db.prepare(`SELECT id FROM libraries WHERE slug = 'periodicals'`).get() as { id: number }).id;
    assertSmoke(
      !hasPeriodicalIssueHint({ title: 'Практическая электроника для начинающих' }),
      'ordinary technical title was classified as a periodical',
    );
    assertSmoke(
      routeSmoke.resolve(undefined, undefined, undefined, undefined, {
        title: 'Практическая электроника для начинающих',
      }) !== periodicalsId,
      'periodical routing captured an ordinary technical book',
    );
    assertSmoke(
      routeSmoke.resolve(undefined, undefined, undefined, undefined, {
        title: 'Upgrade PC № 5, 2012',
      }) === periodicalsId,
      'periodical routing missed a named issue with a number',
    );
    assertSmoke(
      routeSmoke.resolve(undefined, undefined, undefined, undefined, {
        filePath: 'fs://1/Журналы/Новый журнал.pdf',
      }) === periodicalsId,
      'periodical routing missed a dedicated periodicals folder',
    );

    const authorMergeBook = bookService.create({
      title: 'Metadata author merge smoke',
      author: 'OriginalMergeAuthor',
      authors: ['OriginalMergeAuthor'],
      libraryId: 1,
    });
    const metadataSourceLinkWriter = new SourceLinkWriter(createStatements(db));
    metadataSourceLinkWriter.insert(authorMergeBook.id!, createdSource.source, {
      title: 'Resolved observation title',
      authors: ['Observed Author'],
      format: 'epub',
      filePath: 'upload://metadata-observation.epub',
      sourceMetadata: {
        metadataObservation: {
          extractor: 'epub',
          observedTitle: 'Raw OPF title',
          resolvedTitle: 'Resolved observation title',
          observedAuthors: ['Observed Author'],
          observedYear: 2024,
          isbn: '9783161484100',
          fieldProvenance: { title: 'epub-structured', isbn: 'epub-structured' },
        },
      },
    });
    const storedObservation = db.prepare(`
      SELECT extractor, observed_title, resolved_title, observed_isbn, field_provenance
      FROM book_file_metadata
      WHERE source_id = ? AND file_path = ?
    `).get(sourceId, 'upload://metadata-observation.epub') as {
      extractor: string;
      observed_title: string;
      resolved_title: string;
      observed_isbn: string;
      field_provenance: string;
    } | undefined;
    assertSmoke(
      storedObservation?.extractor === 'epub'
        && storedObservation.observed_title === 'Raw OPF title'
        && storedObservation.resolved_title === 'Resolved observation title'
        && storedObservation.observed_isbn === '9783161484100'
        && storedObservation.field_provenance.includes('epub-structured'),
      'source-link writer did not persist the file metadata observation',
    );
    metadataSourceLinkWriter.insert(authorMergeBook.id!, createdSource.source, {
      title: 'PDF provenance smoke',
      authors: [],
      format: 'pdf',
      filePath: 'upload://metadata-observation-garbage.pdf',
      sourceMetadata: {
        metadataObservation: {
          extractor: 'pdf',
          observedAuthors: ['[]', '1013134417'],
          observedYear: 3025,
          technicalDate: '1601-01-01T00:00:00Z',
          isbn: '9783161484101',
          language: 'unknown-language',
          pages: -5,
        },
      },
    });
    const sanitizedObservation = db.prepare(`
      SELECT observed_authors, observed_year, technical_date, observed_isbn, observed_language, observed_pages
      FROM book_file_metadata
      WHERE source_id = ? AND file_path = ?
    `).get(sourceId, 'upload://metadata-observation-garbage.pdf') as {
      observed_authors: string | null;
      observed_year: number | null;
      technical_date: string | null;
      observed_isbn: string | null;
      observed_language: string | null;
      observed_pages: number | null;
    } | undefined;
    assertSmoke(
      sanitizedObservation != null
        && sanitizedObservation.observed_authors == null
        && sanitizedObservation.observed_year == null
        && sanitizedObservation.technical_date === '1601-01-01T00:00:00Z'
        && sanitizedObservation.observed_isbn == null
        && sanitizedObservation.observed_language == null
        && sanitizedObservation.observed_pages == null,
      'source-link writer did not isolate technical provenance from invalid metadata',
    );
    const importWriter = new BookImportWriter(
      db,
      createdSource.source,
      createStatements(db),
      new EnumCache(db),
      new LibraryRouter(db),
      new CategoryCache(db),
    );
    importWriter.mergeDuplicateMetadata({
      title: 'Metadata author merge smoke',
      authors: ['IncomingMergeAuthor'],
      format: 'fb2',
      filePath: 'smoke://metadata-author-merge.fb2',
    }, {
      bookId: authorMergeBook.id!,
      title: 'Metadata author merge smoke',
      reason: 'md5',
    });
    const mergedAuthorRow = db.prepare(`
      SELECT b.author, COUNT(ba.author_id) AS author_count
      FROM books b
      LEFT JOIN book_authors ba ON ba.book_id = b.id
      WHERE b.id = ?
      GROUP BY b.id
    `).get(authorMergeBook.id!) as { author: string | null; author_count: number };
    assertSmoke(
      mergedAuthorRow.author === 'OriginalMergeAuthor' && mergedAuthorRow.author_count === 2,
      'duplicate enrichment replaced or discarded existing authors',
    );
    assertSmoke(
      db.prepare(`SELECT rowid FROM books_fts WHERE rowid = ? AND books_fts MATCH 'IncomingMergeAuthor'`)
        .get(authorMergeBook.id!),
      'duplicate enrichment did not refresh FTS with the additional author',
    );

    const qualityBook = bookService.create({
      title: 'Stored metadata quality smoke',
      author: 'QualityAuthor',
      authors: ['QualityAuthor'],
      isbn: '9783161484101',
      libraryId: 1,
    });
    const initialStoredQuality = qualityBook.dataQuality ?? -1;
    const upgradedQualityBook = bookService.update(qualityBook.id!, {
      isbn: '9783161484100',
      language: 'en',
      description: 'A detailed annotation about the stored metadata quality smoke book, its characters, conflict, and the choices they make throughout the story.',
    });
    assertSmoke(
      (upgradedQualityBook?.dataQuality ?? -1) > initialStoredQuality,
      'book update did not recalculate derived metadata quality',
    );

    db.exec(`
      CREATE TEMP TRIGGER smoke_fail_atomic_create
      BEFORE INSERT ON book_tags
      WHEN EXISTS (
        SELECT 1 FROM enum_tags et
        WHERE et.id = NEW.tag_id AND et.name = 'Atomic failure tag'
      )
      BEGIN
        SELECT RAISE(ABORT, 'atomic create smoke failure');
      END
    `);
    let createRolledBack = false;
    try {
      bookService.create({
        title: 'Atomic create must rollback',
        authors: ['Atomic Author'],
        tags: ['Atomic failure tag'],
        libraryId: 1,
      });
    } catch {
      createRolledBack = true;
    }
    db.exec(`DROP TRIGGER smoke_fail_atomic_create`);
    assertSmoke(createRolledBack, 'atomic create smoke trigger did not fail');
    assertSmoke(
      !db.prepare(`SELECT 1 FROM books WHERE title = 'Atomic create must rollback'`).get()
        && !db.prepare(`SELECT 1 FROM enum_tags WHERE name = 'Atomic failure tag'`).get(),
      'book create left partial book or enum rows after a relation failure',
    );

    const mutationBook = bookService.create({
      title: 'Atomic update original',
      author: 'Original Mutation Author',
      authors: ['Original Mutation Author'],
      genres: ['Stable mutation genre'],
      tags: ['Stable mutation tag'],
      series: 'Stable mutation series',
      seriesIndex: 1,
      libraryId: 1,
    });
    db.exec(`
      CREATE TEMP TRIGGER smoke_fail_atomic_update
      BEFORE INSERT ON book_tags
      WHEN NEW.book_id = ${mutationBook.id!}
      BEGIN
        SELECT RAISE(ABORT, 'atomic update smoke failure');
      END
    `);

    const selectiveUpdate = bookService.update(mutationBook.id!, {
      authors: ['  Updated Mutation Author  ', 'updated mutation author'],
    });
    assertSmoke(
      selectiveUpdate?.authors?.length === 1
        && selectiveUpdate.authors[0] === 'Updated Mutation Author'
        && selectiveUpdate.genres?.includes('Stable mutation genre')
        && selectiveUpdate.tags?.includes('Stable mutation tag'),
      'selective author update rewrote unrelated genres/tags or kept duplicate names',
    );

    let updateRolledBack = false;
    try {
      bookService.update(mutationBook.id!, {
        title: 'Atomic update rolled back',
        tags: ['Replacement mutation tag'],
        series: 'Replacement mutation series',
      });
    } catch {
      updateRolledBack = true;
    }
    db.exec(`DROP TRIGGER smoke_fail_atomic_update`);
    const afterRollback = bookService.findById(mutationBook.id!);
    assertSmoke(updateRolledBack, 'atomic update smoke trigger did not fail');
    assertSmoke(
      afterRollback?.title === 'Atomic update original'
        && afterRollback.series === 'Stable mutation series'
        && afterRollback.tags?.includes('Stable mutation tag')
        && !db.prepare(`SELECT 1 FROM enum_tags WHERE name = 'Replacement mutation tag'`).get()
        && !db.prepare(`SELECT 1 FROM enum_series WHERE name = 'Replacement mutation series'`).get(),
      'book update left partial scalar, relation, or enum changes after failure',
    );

    const indexOnlyUpdate = bookService.update(mutationBook.id!, { seriesIndex: 2 });
    assertSmoke(
      indexOnlyUpdate?.series === 'Stable mutation series' && indexOnlyUpdate.seriesIndex === 2,
      'series-index-only update discarded the existing series',
    );

    db.prepare(`
      INSERT INTO book_files (book_id, source_id, format, file_path, is_primary, created_at)
      VALUES (?, ?, 'epub', 'C:/smoke/atomic-delete.epub', 1, unixepoch())
    `).run(mutationBook.id!, sourceId);
    db.exec(`
      CREATE TEMP TRIGGER smoke_fail_atomic_delete
      BEFORE DELETE ON book_files
      WHEN OLD.book_id = ${mutationBook.id!}
      BEGIN
        SELECT RAISE(ABORT, 'atomic delete smoke failure');
      END
    `);
    let deleteRolledBack = false;
    try {
      bookService.delete(mutationBook.id!, true);
    } catch {
      deleteRolledBack = true;
    }
    db.exec(`DROP TRIGGER smoke_fail_atomic_delete`);
    assertSmoke(
      deleteRolledBack
        && bookService.findById(mutationBook.id!) != null
        && db.prepare(`SELECT 1 FROM book_authors WHERE book_id = ?`).get(mutationBook.id!) != null
        && db.prepare(`SELECT rowid FROM books_fts WHERE rowid = ? AND books_fts MATCH 'Atomic'`)
          .get(mutationBook.id!) != null,
      'hard delete left partial book, relation, or FTS changes after failure',
    );

    const editorUpdated = bookService.updateFromEditor(
      mutationBook.id!,
      parseBookEditorMutation({
        title: 'Atomic editor update.pdf',
        author: '  Editor Mutation Author  ',
        language: '한국어',
        libraryId: smokeLibrary.id,
        categoryIds: [rootCategory.id, rootCategory.id],
      }),
    );
    assertSmoke(
      editorUpdated?.title === 'Atomic editor update'
        && editorUpdated.author === 'Editor Mutation Author'
        && editorUpdated.authors?.length === 1
        && editorUpdated.language === 'ko'
        && editorUpdated.libraryId === smokeLibrary.id
        && bookService.getBookCategoryIds(mutationBook.id!).length === 1
        && bookService.getBookCategoryIds(mutationBook.id!)[0] === rootCategory.id
        && db.prepare(`SELECT rowid FROM books_fts WHERE rowid = ? AND books_fts MATCH 'Editor'`)
          .get(mutationBook.id!) != null,
      'atomic editor update did not synchronize metadata, FTS, library, and categories',
    );

    const foreignCategory = db.prepare(`SELECT id FROM categories WHERE library_id = 1 ORDER BY id LIMIT 1`)
      .get() as { id: number };
    let foreignCategoryRejected = false;
    try {
      bookService.updateFromEditor(
        mutationBook.id!,
        parseBookEditorMutation({
          title: 'Editor update must rollback',
          libraryId: smokeLibrary.id,
          categoryIds: [foreignCategory.id],
        }),
      );
    } catch (error) {
      foreignCategoryRejected = error instanceof BookMutationValidationError;
    }
    const afterEditorRollback = bookService.findById(mutationBook.id!);
    assertSmoke(
      foreignCategoryRejected
        && afterEditorRollback?.title === 'Atomic editor update'
        && afterEditorRollback.libraryId === smokeLibrary.id
        && bookService.getBookCategoryIds(mutationBook.id!)[0] === rootCategory.id,
      'editor update did not rollback metadata when category validation failed',
    );
    const movedWithoutCategories = bookService.updateFromEditor(
      mutationBook.id!,
      parseBookEditorMutation({ libraryId: 1 }),
    );
    assertSmoke(
      movedWithoutCategories?.libraryId === 1
        && bookService.getBookCategoryIds(mutationBook.id!).length === 0,
      'library move without categoryIds retained categories from the previous library',
    );

    // EnumCache is intentionally lazy. A tiny cache forces eviction and proves
    // that both pre-existing and newly-created enum values still resolve.
    const lazyEnums = new EnumCache(db, { maxEntries: 1 });
    const seededGenre = lazyEnums.genreId('Фэнтези');
    const smokeAuthorA = lazyEnums.authorId('Smoke enum author A');
    lazyEnums.authorId('Smoke enum author B');
    assertSmoke(lazyEnums.authorId('Smoke enum author A') === smokeAuthorA, 'lazy EnumCache did not reload an evicted author');
    assertSmoke(lazyEnums.genreId('Фэнтези') === seededGenre, 'lazy EnumCache did not resolve a seeded genre');
    db.exec(`
      CREATE TEMP TABLE smoke_genre_updates (count INTEGER NOT NULL);
      INSERT INTO smoke_genre_updates VALUES (0);
      CREATE TEMP TRIGGER smoke_count_genre_updates
      AFTER UPDATE ON enum_genres
      WHEN NEW.name = 'Smoke enriched genre'
      BEGIN
        UPDATE smoke_genre_updates SET count = count + 1;
      END;
    `);
    const enrichedEnums = new EnumCache(db, { maxEntries: 10 });
    for (let index = 0; index < 10; index++) {
      enrichedEnums.genreId('Smoke enriched genre', 'Smoke genre group', 'smoke_genre_code');
    }
    const repeatedGenreUpdates = (db.prepare(`SELECT count FROM smoke_genre_updates`).get() as {
      count: number;
    }).count;
    assertSmoke(repeatedGenreUpdates === 0,
      `cached genre enrichment executed ${repeatedGenreUpdates} redundant UPSERTs`);
    db.exec(`DROP TRIGGER smoke_count_genre_updates; DROP TABLE smoke_genre_updates`);

    // Force FastDedup's disk-backed mode on a small database. It validates the
    // same matching keys used on production-sized catalogs without allocating
    // a synthetic million-book dataset during every smoke run.
    const dedupNow = Math.floor(Date.now() / 1000);
    const dedupBookId = db.prepare(`
      INSERT INTO books (title, author, isbn, date_added, library_id, title_sort, author_sort)
      VALUES (?, ?, ?, ?, 1, ?, ?)
    `).run(
      'Ёж, тест!', 'Smoke Dedup Author', '978-1-4028-9462-6', dedupNow,
      'еж тест', 'smoke dedup author',
    ).lastInsertRowid as number;
    db.prepare(`
      INSERT INTO book_files (book_id, source_id, format, file_path, md5, is_primary, created_at)
      VALUES (?, ?, 'fb2', ?, ?, 1, ?)
    `).run(dedupBookId, sourceId, 'C:/smoke/Smoke Dedup Original.fb2', 'ABCDEF0123456789ABCDEF0123456789', dedupNow);
    db.prepare(`
      INSERT INTO book_source_inpx (book_id, source_id, lib_id, folder)
      VALUES (?, ?, ?, NULL)
    `).run(dedupBookId, sourceId, 'smoke-inpx-lib-id');
    const filesystemWorkKey = makeFilesystemWorkKey('Author Folder/Smoke Dedup Original.pdf');
    assertSmoke(
      filesystemWorkKey === 'author folder/smoke dedup original',
      `filesystem work key was not normalized: ${filesystemWorkKey}`,
    );
    assertSmoke(
      filesystemWorkKeyFromVirtualPath(
        `fs://${sourceId}/Author Folder/Smoke Dedup Original.epub`,
        sourceId,
      ) === filesystemWorkKey,
      'filesystem work key did not decode a matching virtual path',
    );
    assertSmoke(
      filesystemWorkKeyFromVirtualPath(
        `fs://${sourceId + 1}/Author Folder/Smoke Dedup Original.epub`,
        sourceId,
      ) === null,
      'filesystem work key accepted a virtual path from another source',
    );
    assertSmoke(
      classifyFilesystemCandidate('Manual/README.md').kind === 'material'
        && classifyFilesystemCandidate('examples/src/demo.pdf').kind === 'material'
        && classifyFilesystemCandidate('Books/Technical manual.pdf').kind === 'book',
      'filesystem artefact classifier did not separate support files from books',
    );
    db.prepare(`
      INSERT INTO book_source_filesystem_groups (source_id, work_key, book_id, representative_path)
      VALUES (?, ?, ?, ?)
    `).run(
      sourceId,
      filesystemWorkKey,
      dedupBookId,
      `fs://${sourceId}/Author Folder/Smoke Dedup Original.pdf`,
    );

    const diskDedup = new FastDedup(db, { maxInMemoryBooks: 0 });
    const diskBook = {
      title: 'unrelated', authors: [], format: 'fb2', filePath: 'C:/incoming/other.fb2',
    };
    assertSmoke(
      diskDedup.check({ ...diskBook, md5: 'abcdef0123456789abcdef0123456789' }, sourceId)?.reason === 'md5',
      'disk-backed FastDedup did not match case-normalized MD5',
    );
    assertSmoke(
      diskDedup.check({ ...diskBook, isbn: '978 1 4028 9462 6' }, sourceId)?.reason === 'isbn',
      'disk-backed FastDedup did not match normalized ISBN',
    );
    assertSmoke(
      diskDedup.check({ ...diskBook, sourceMetadata: { libId: 'smoke-inpx-lib-id' } }, sourceId)?.reason === 'inpx_lib_id',
      'disk-backed FastDedup did not match INPX identity',
    );
    assertSmoke(
      diskDedup.check({
        ...diskBook,
        filePath: `fs://${sourceId}/Author Folder/Smoke Dedup Original.epub`,
        sourceMetadata: { filesystemWorkKey },
      }, sourceId)?.reason === 'filesystem_work_key',
      'disk-backed FastDedup did not match a source-scoped filesystem work key',
    );
    assertSmoke(
      diskDedup.check({
        ...diskBook,
        sourceMetadata: { filesystemWorkKey },
      }, sourceId + 1) === null,
      'disk-backed FastDedup joined equal filesystem names from different sources',
    );
    assertSmoke(
      diskDedup.check({ ...diskBook, filePath: 'D:/new/Smoke Dedup Original.epub' }, sourceId) === null,
      'disk-backed FastDedup treated a filename as a strong identity',
    );
    assertSmoke(
      diskDedup.check({ ...diskBook, title: 'Еж тест', authors: [] }, sourceId) === null,
      'disk-backed FastDedup merged a title without an author',
    );
    assertSmoke(
      diskDedup.check({ ...diskBook, title: 'Еж тест', authors: ['Smoke Dedup Author'] }, sourceId)?.reason === 'title_author',
      'disk-backed FastDedup did not match normalized title and author',
    );

    const runtimeDedupId = db.prepare(`
      INSERT INTO books (title, author, date_added, library_id, title_sort, author_sort)
      VALUES (?, ?, ?, 1, ?, ?)
    `).run('Runtime Dedup', 'Runtime Author', dedupNow, 'runtime dedup', 'runtime author').lastInsertRowid as number;
    const runtimeBook = {
      title: 'Runtime Dedup', authors: ['Runtime Author'], format: 'fb2',
      filePath: `fs://${sourceId}/Runtime/Runtime Dedup.fb2`,
      md5: '0123456789abcdef0123456789abcdef',
      sourceMetadata: { filesystemWorkKey: 'runtime/runtime dedup' },
    };
    diskDedup.register(runtimeBook, sourceId, runtimeDedupId);
    assertSmoke(
      diskDedup.check(runtimeBook, sourceId)?.bookId === runtimeDedupId,
      'disk-backed FastDedup did not register a book written during import',
    );
    assertSmoke(
      diskDedup.check({
        ...runtimeBook,
        title: 'Unrelated extractor title',
        authors: [],
        filePath: `fs://${sourceId}/Runtime/Runtime Dedup.epub`,
      }, sourceId)?.reason === 'filesystem_work_key',
      'disk-backed FastDedup did not register a filesystem work written during import',
    );
    assertSmoke(
      diskDedup.check({
        ...diskBook,
        md5: runtimeBook.md5,
        filePath: `fs://${sourceId}/Different/Runtime Copy.fb2`,
      }, sourceId)?.reason === 'md5',
      'disk-backed FastDedup did not register an MD5 written during import',
    );
    diskDedup.dispose();

    const memoryDedup = new FastDedup(db, { maxInMemoryBooks: 100_000 });
    assertSmoke(
      memoryDedup.check({ ...diskBook, filePath: 'D:/new/Smoke Dedup Original.epub' }, sourceId) === null,
      'in-memory FastDedup treated a filename as a strong identity',
    );
    assertSmoke(
      memoryDedup.check({ ...diskBook, title: 'Еж тест', authors: [] }, sourceId) === null,
      'in-memory FastDedup merged a title without an author',
    );
    assertSmoke(
      memoryDedup.check({ ...diskBook, title: 'Еж тест', authors: ['Smoke Dedup Author'] }, sourceId)?.reason === 'title_author',
      'in-memory FastDedup did not match normalized title and author',
    );
    assertSmoke(
      memoryDedup.check({
        ...diskBook,
        sourceMetadata: { filesystemWorkKey },
      }, sourceId)?.reason === 'filesystem_work_key',
      'in-memory FastDedup did not preload filesystem work identities',
    );
    memoryDedup.dispose();

    const firstLeaseJob = sourceService.createJob(sourceId);
    const secondLeaseJob = sourceService.createJob(sourceId);
    const firstLease = acquireCatalogWriteLease(db, firstLeaseJob.id);
    assertSmoke(firstLease.acquired, 'catalog write lease was not acquired');
    const competingLease = acquireCatalogWriteLease(db, secondLeaseJob.id);
    assertSmoke(
      !competingLease.acquired && competingLease.holderJobId === firstLeaseJob.id,
      'catalog write lease allowed a concurrent import',
    );
    const scanLeaseOwner = filesystemScanLeaseOwner(999_999);
    const competingScanLease = acquireCatalogWriteLease(db, scanLeaseOwner);
    assertSmoke(
      !competingScanLease.acquired && competingScanLease.holderOwner === `import:${firstLeaseJob.id}`,
      'catalog write lease allowed a filesystem scan during import',
    );
    releaseCatalogWriteLease(db, firstLeaseJob.id);
    assertSmoke(
      acquireCatalogWriteLease(db, scanLeaseOwner).acquired,
      'filesystem scan could not acquire the released catalog write lease',
    );
    const importDuringScan = acquireCatalogWriteLease(db, secondLeaseJob.id);
    assertSmoke(
      !importDuringScan.acquired && importDuringScan.holderOwner === scanLeaseOwner,
      'catalog write lease allowed an import during filesystem scan',
    );
    releaseCatalogWriteLease(db, scanLeaseOwner);
    assertSmoke(
      acquireCatalogWriteLease(db, secondLeaseJob.id).acquired,
      'catalog write lease was not released after filesystem scan',
    );
    releaseCatalogWriteLease(db, secondLeaseJob.id);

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
    let concurrentExportRejected = false;
    try {
      adminJobService.createJob('inpx_export', { outputDir: 'tmp/competing' });
    } catch {
      concurrentExportRejected = true;
    }
    assertSmoke(concurrentExportRejected, 'active INPX export guard allowed a second pending job');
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
    const relationAuthorId = db.prepare(`INSERT INTO enum_authors (name) VALUES (?)`).run('Smoke List Author').lastInsertRowid as number;
    const relationGenreId = db.prepare(`INSERT INTO enum_genres (name) VALUES (?)`).run('Smoke List Genre').lastInsertRowid as number;
    const relationTagId = db.prepare(`INSERT INTO enum_tags (name) VALUES (?)`).run('Smoke List Tag').lastInsertRowid as number;
    const relationSeriesId = db.prepare(`INSERT INTO enum_series (name) VALUES (?)`).run('Smoke List Series').lastInsertRowid as number;
    const relationLanguageId = db.prepare(`INSERT INTO enum_languages (code) VALUES (?)`).run('smoke').lastInsertRowid as number;
    const relationPublisherId = db.prepare(`INSERT INTO enum_publishers (name) VALUES (?)`).run('Smoke List Publisher').lastInsertRowid as number;
    const relationBookId = db.prepare(`
      INSERT INTO books (
        title, author, isbn, subjects, publisher_id, date_added, age_restriction,
        language_id, library_id, title_sort, author_sort
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      'Smoke List Relations', 'Smoke List Author', '9780000000000', JSON.stringify(['Smoke Subject']),
      relationPublisherId, now, 18, relationLanguageId, 'smoke list relations', 'smoke list author',
    ).lastInsertRowid as number;
    db.prepare(`INSERT INTO book_authors (book_id, author_id, position) VALUES (?, ?, 0)`).run(relationBookId, relationAuthorId);
    db.prepare(`INSERT INTO book_genres (book_id, genre_id) VALUES (?, ?)`).run(relationBookId, relationGenreId);
    db.prepare(`INSERT INTO book_tags (book_id, tag_id) VALUES (?, ?)`).run(relationBookId, relationTagId);
    db.prepare(`INSERT INTO book_series (book_id, series_id, series_index, position) VALUES (?, ?, 3, 0)`)
      .run(relationBookId, relationSeriesId);
    db.prepare(`
      INSERT INTO book_files (book_id, source_id, format, file_path, file_size, is_primary, created_at)
      VALUES (?, ?, 'epub', ?, 11, 1, ?), (?, ?, 'fb2', ?, 13, 0, ?)
    `).run(
      relationBookId, sourceId, 'smoke://relations.epub', now,
      relationBookId, sourceId, 'smoke://relations.fb2', now,
    );
    db.prepare(`
      INSERT INTO user_reading_list (user_id, book_id, status, created_at, updated_at)
      VALUES (1, ?, 'want_to_read', ?, ?)
    `).run(relationBookId, now, now);
    db.prepare(`UPDATE books SET rating = 4.25 WHERE id = ?`).run(relationBookId);
    db.prepare(`UPDATE books SET rating = 2.5 WHERE title = 'Migration Smoke Book'`).run();
    const relationCategoryId = db.prepare(`
      INSERT INTO categories (library_id, name, slug, sort_order)
      VALUES (1, 'Smoke relation category', 'smoke-relation-category', 999)
    `).run().lastInsertRowid as number;
    db.prepare(`INSERT INTO books_to_categories (book_id, category_id) VALUES (?, ?)`)
      .run(relationBookId, relationCategoryId);

    const hydratedListBook = bookService.findAll({
      libraryId: 1,
      userId: 1,
      limit: 100,
      sortBy: 'title',
    }).books.find((book) => book.id === relationBookId);
    assertSmoke(hydratedListBook, 'bookService list omitted relation smoke book');
    assertSmoke(hydratedListBook.authors?.[0] === 'Smoke List Author', 'bookService list did not hydrate authors');
    assertSmoke(hydratedListBook.genres?.[0] === 'Smoke List Genre', 'bookService list did not hydrate genres');
    assertSmoke(hydratedListBook.tags?.[0] === 'Smoke List Tag', 'bookService list did not hydrate tags');
    assertSmoke(hydratedListBook.series === 'Smoke List Series' && hydratedListBook.seriesIndex === 3, 'bookService list did not hydrate series');
    assertSmoke(hydratedListBook.language === 'smoke' && hydratedListBook.publisher === 'Smoke List Publisher', 'bookService list did not hydrate enums');
    assertSmoke(hydratedListBook.formats?.join(',') === 'epub,fb2', 'bookService list did not hydrate formats');
    assertSmoke(hydratedListBook.primaryFilePath === 'smoke://relations.epub' && hydratedListBook.totalFileSize === 24, 'bookService list did not hydrate file metadata');
    assertSmoke(hydratedListBook.readingListStatus === 'want_to_read', 'bookService list did not hydrate reading status');
    const relationDetailBook = bookService.findById(relationBookId);
    assertSmoke(
      relationDetailBook?.authorLinks?.[0]?.id === relationAuthorId
        && relationDetailBook.authorLinks[0].name === 'Smoke List Author',
      'book detail did not expose author profile links',
    );
    const authorCatalog = bookService.findCatalog({
      authorIds: [relationAuthorId],
      libraryId: 1,
      limit: 10,
    });
    assertSmoke(
      authorCatalog.total === 1 && authorCatalog.books[0]?.id === relationBookId,
      'author-id catalog filter returned the wrong books',
    );

    const ratingDesc = bookService.findAll({ libraryId: 1, sortBy: 'rating', limit: 100 }).books;
    const ratingAsc = bookService.findAll({ libraryId: 1, sortBy: 'rating_asc', limit: 100 }).books;
    assertSmoke(
      ratingDesc[0]?.rating === 4.25 && ratingDesc[1]?.rating === 2.5 && ratingDesc.at(-1)?.rating == null,
      'descending rating sort order is incorrect',
    );
    assertSmoke(
      ratingAsc[0]?.rating === 2.5 && ratingAsc[1]?.rating === 4.25 && ratingAsc.at(-1)?.rating == null,
      'ascending rating sort order is incorrect',
    );
    const ratingCursorPage = bookService.findAll({ libraryId: 1, sortBy: 'rating', limit: 1 });
    assertSmoke(ratingCursorPage.nextCursor, 'rating sort did not expose a cursor');
    const nextRatingCursorPage = bookService.findAll({
      libraryId: 1,
      sortBy: 'rating',
      limit: 1,
      cursor: decodeBookListCursor(ratingCursorPage.nextCursor),
    });
    assertSmoke(
      nextRatingCursorPage.books[0]?.rating === 2.5,
      'rating cursor did not preserve a fractional rating',
    );

    const firstCursorPage = bookService.findAll({ libraryId: 1, sortBy: 'title', limit: 2 });
    assertSmoke(firstCursorPage.books.length === 2, 'cursor smoke needs at least two books');
    assertSmoke(firstCursorPage.nextCursor, 'first cursor page did not expose nextCursor');
    const secondCursorPage = bookService.findAll({
      libraryId: 1,
      sortBy: 'title',
      limit: 2,
      cursor: decodeBookListCursor(firstCursorPage.nextCursor),
    });
    assertSmoke(
      secondCursorPage.books.every((book) => !firstCursorPage.books.some((first) => first.id === book.id)),
      'cursor pagination returned a duplicate from the previous page',
    );
    assertSmoke(secondCursorPage.previousCursor, 'second cursor page did not expose previousCursor');
    const previousCursorPage = bookService.findAll({
      libraryId: 1,
      sortBy: 'title',
      limit: 2,
      cursor: decodeBookListCursor(secondCursorPage.previousCursor),
    });
    assertSmoke(
      previousCursorPage.books.map((book) => book.id).join(',') === firstCursorPage.books.map((book) => book.id).join(','),
      'previous cursor did not return to the original page',
    );

    for (const cursorSort of BOOK_LIST_SORTS) {
      const expectedIds = bookService.findAll({ libraryId: 1, sortBy: cursorSort, limit: 100 })
        .books.map((book) => book.id);
      const traversedIds: number[] = [];
      let cursorToken: string | undefined;
      let cursorPages = 0;
      do {
        const cursorPage = bookService.findAll({
          libraryId: 1,
          sortBy: cursorSort,
          limit: 2,
          cursor: cursorToken ? decodeBookListCursor(cursorToken) : undefined,
        });
        traversedIds.push(...cursorPage.books.map((book) => book.id!));
        cursorToken = cursorPage.nextCursor;
        cursorPages++;
        assertSmoke(cursorPages <= expectedIds.length + 1, `cursor loop did not terminate for ${cursorSort}`);
      } while (cursorToken);

      assertSmoke(
        traversedIds.join(',') === expectedIds.join(','),
        `cursor order mismatch for ${cursorSort}: ${traversedIds.join(',')} != ${expectedIds.join(',')}`,
      );
    }

    const initialFiltersMeta = bookService.getFiltersMeta(1);
    assertSmoke(initialFiltersMeta.genres.includes('Smoke List Genre'), 'filter metadata omitted an active genre');
    bookService.create({
      title: 'Smoke Filter Cache Book',
      libraryId: 1,
      authors: ['Smoke Filter Cache Author'],
      genres: ['Smoke Filter Cache Genre'],
      tags: ['Smoke Filter Cache Tag'],
      series: 'Smoke Filter Cache Series',
    });
    const refreshedFiltersMeta = bookService.getFiltersMeta(1);
    assertSmoke(
      refreshedFiltersMeta.genres.includes('Smoke Filter Cache Genre')
        && refreshedFiltersMeta.authorCount > initialFiltersMeta.authorCount
        && refreshedFiltersMeta.seriesCount > initialFiltersMeta.seriesCount
        && refreshedFiltersMeta.tagCount > initialFiltersMeta.tagCount,
      'persisted filter metadata cache was not invalidated after a book mutation',
    );
    const catalogDescriptionBook = bookService.create({
      title: 'Smoke Catalog Description',
      libraryId: 1,
      description: '<p>Smoke <b>catalog</b>&nbsp;annotation</p><p>continues</p> '.repeat(20),
    });
    const gridCatalogBook = bookService.findCatalog({
      libraryId: 1,
      limit: 100,
      includeDescription: false,
    }).books.find((book) => book.id === catalogDescriptionBook.id);
    assertSmoke(
      gridCatalogBook?.description === undefined,
      'grid catalog projection serialized an unused description',
    );
    const listCatalogBook = bookService.findCatalog({
      libraryId: 1,
      limit: 100,
      includeDescription: true,
    }).books.find((book) => book.id === catalogDescriptionBook.id);
    assertSmoke(
      listCatalogBook?.description != null
        && listCatalogBook.description.length <= 561
        && !listCatalogBook.description.includes('<')
        && !listCatalogBook.description.includes('&nbsp;'),
      'list catalog description preview is not normalized or exceeds its payload budget',
    );
    const obsoleteTempFilterTable = db.prepare(`
      SELECT 1 FROM sqlite_temp_master WHERE type = 'table' AND name = '_tmp_lib_books'
    `).get();
    assertSmoke(!obsoleteTempFilterTable, 'filter metadata calculation left a temporary table behind');
    assertSmoke(
      bookService.searchFilters('authors', 'Smoke List', 1, 500).includes('Smoke List Author'),
      'filter autocomplete did not return an active library author',
    );
    assertSmoke(
      bookService.searchFilters('tags', '%', 1).length === 0,
      'filter autocomplete treated a literal percent as a wildcard',
    );

    const hydratedReadingListBook = readingListService.list({
      userId: 1,
      status: 'want_to_read',
      limit: 10,
    }).books.find((book) => book.id === relationBookId);
    assertSmoke(hydratedReadingListBook?.authors?.[0] === 'Smoke List Author', 'reading list did not hydrate authors');
    assertSmoke(hydratedReadingListBook?.formats?.join(',') === 'epub,fb2', 'reading list did not hydrate files');
    assertSmoke(hydratedReadingListBook?.readingProgress === null, 'reading list created progress unexpectedly');

    const hydratedFolderBook = folderService.browse({
      libraryId: 1,
      categoryId: relationCategoryId,
      page: 1,
      limit: 10,
      q: '',
      sortBy: 'title',
    }).books.find((book) => book.id === relationBookId);
    assertSmoke(hydratedFolderBook?.authors?.[0] === 'Smoke List Author', 'folder browser did not hydrate authors');
    assertSmoke(hydratedFolderBook?.formats?.join(',') === 'epub,fb2', 'folder browser did not hydrate files');
    const relationFolder = folderService.browse({
      libraryId: 1,
      categoryId: null,
      page: 1,
      limit: 10,
      q: '',
      sortBy: 'title',
    }).folders.find((folder) => folder.id === relationCategoryId);
    assertSmoke(relationFolder?.bookCount === 1 && relationFolder.directBookCount === 1, 'folder browser counts are incorrect');

    const paginationTagId = db.prepare(`INSERT INTO enum_tags (name) VALUES (?)`)
      .run('Smoke Pagination Tag').lastInsertRowid as number;
    const paginationBookIds = [
      ['Smoke Pagination 1999', 1999],
      ['Smoke Pagination 2001', 2001],
      ['Smoke Pagination 2002', 2002],
      ['Smoke Pagination Null A', null],
      ['Smoke Pagination Null B', null],
    ].map(([title, year]) => {
      const bookId = db.prepare(`
        INSERT INTO books (title, year, date_added, library_id, title_sort, author_sort)
        VALUES (?, ?, ?, 1, ?, '')
      `).run(title, year, now, String(title).toLowerCase()).lastInsertRowid as number;
      db.prepare(`INSERT INTO book_tags (book_id, tag_id) VALUES (?, ?)`).run(bookId, paginationTagId);
      return bookId;
    });
    const paginationQuery = { libraryId: 1, tags: ['Smoke Pagination Tag'], sortBy: 'year_asc' as const };
    const allPaginationIds = bookService.findAll({ ...paginationQuery, page: 1, limit: 10 }).books
      .flatMap((book) => book.id == null ? [] : [book.id]);
    const pagedPaginationIds = [1, 2, 3].flatMap((page) =>
      bookService.findAll({ ...paginationQuery, page, limit: 2 }).books
        .flatMap((book) => book.id == null ? [] : [book.id])
    );
    assertSmoke(JSON.stringify(pagedPaginationIds) === JSON.stringify(allPaginationIds), 'reverse book pagination changed order or skipped rows');
    assertSmoke(
      bookService.findAll({ ...paginationQuery, page: 99, limit: 2 }).books.length === 0,
      'out-of-range book pagination returned rows',
    );
    assertSmoke(
      allPaginationIds.length === paginationBookIds.length && allPaginationIds.slice(-2).every((id) => paginationBookIds.includes(id)),
      'year ascending pagination did not keep NULL years at the end',
    );

    const insertReadingList = db.prepare(`
      INSERT INTO user_reading_list (user_id, book_id, status, created_at, updated_at)
      VALUES (1, ?, 'read', ?, ?)
    `);
    paginationBookIds.forEach((bookId, index) => insertReadingList.run(bookId, now + index, now + index));
    const allReadingListIds = readingListService.list({
      userId: 1, status: 'read', sortBy: 'year_asc', page: 1, limit: 10,
    }).books.flatMap((book) => book.id == null ? [] : [book.id]);
    const pagedReadingListIds = [1, 2, 3].flatMap((page) => readingListService.list({
      userId: 1, status: 'read', sortBy: 'year_asc', page, limit: 2,
    }).books.flatMap((book) => book.id == null ? [] : [book.id]));
    assertSmoke(
      JSON.stringify(pagedReadingListIds) === JSON.stringify(allReadingListIds),
      'reading list reverse pagination changed order or skipped rows',
    );
    assertSmoke(
      readingListService.list({ userId: 1, status: 'read', page: 99, limit: 2 }).books.length === 0,
      'out-of-range reading list pagination returned rows',
    );
    assertSmoke(
      readingListService.list({ userId: 1, status: 'read', q: '%', limit: 10 }).total === 0,
      'reading list search treated a literal percent as a wildcard',
    );

    const nestedParentCategoryId = db.prepare(`
      INSERT INTO categories (library_id, name, slug, sort_order)
      VALUES (1, 'Smoke nested parent', 'smoke-nested-parent', 1000)
    `).run().lastInsertRowid as number;
    const nestedChildCategoryId = db.prepare(`
      INSERT INTO categories (library_id, name, slug, parent_id, sort_order)
      VALUES (1, 'Smoke nested child', 'smoke-nested-child', ?, 1)
    `).run(nestedParentCategoryId).lastInsertRowid as number;
    const insertNestedBook = (title: string, categoryId: number, deleted = false): number => {
      const bookId = db.prepare(`
        INSERT INTO books (title, date_added, library_id, title_sort, author_sort, deleted_at)
        VALUES (?, ?, 1, ?, '', ?)
      `).run(title, now, title.toLowerCase(), deleted ? now : null).lastInsertRowid as number;
      db.prepare(`INSERT INTO books_to_categories (book_id, category_id) VALUES (?, ?)`).run(bookId, categoryId);
      return bookId;
    };
    const nestedDirectBookId = insertNestedBook('Smoke nested direct', nestedParentCategoryId);
    insertNestedBook('Smoke nested child book', nestedChildCategoryId);
    insertNestedBook('Smoke nested deleted book', nestedChildCategoryId, true);
    const nestedRootFolder = folderService.browse({
      libraryId: 1, categoryId: null, page: 1, limit: 10, q: '', sortBy: 'title',
    }).folders.find((folder) => folder.id === nestedParentCategoryId);
    assertSmoke(
      nestedRootFolder?.bookCount === 2 && nestedRootFolder.directBookCount === 1 && nestedRootFolder.childCount === 1,
      'folder subtree counts include deleted books or omit nested books',
    );
    const nestedParentBrowse = folderService.browse({
      libraryId: 1, categoryId: nestedParentCategoryId, page: 1, limit: 10, q: '***', sortBy: 'title',
    });
    assertSmoke(nestedParentBrowse.booksTotal === 1 && nestedParentBrowse.books[0]?.id === nestedDirectBookId, 'folder FTS fallback or deferred listing failed');
    assertSmoke(
      nestedParentBrowse.folders.some((folder) => folder.id === nestedChildCategoryId && folder.bookCount === 1),
      'folder browse did not scope descendant aggregates to visible child folders',
    );

    const keepId = db.prepare(`
      INSERT INTO books (
        title, author, isbn, year, pages, cover_path,
        date_added, library_id, primary_source_id, title_sort, author_sort
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `).run(
      'Smoke Book', 'Author A', 'invalid-isbn', 999, -5, 'default-cover.svg',
      now, sourceId, 'smoke book', 'author a',
    ).lastInsertRowid as number;
    const mergeId = db.prepare(`
      INSERT INTO books (
        title, author, isbn, year, pages, cover_path,
        date_added, library_id, primary_source_id, title_sort, author_sort
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `).run(
      'Smoke Book Copy', 'Author B', '9783161484100', 2020, 321, '/api/covers/merge.jpg',
      now, sourceId, 'smoke book copy', 'author b',
    ).lastInsertRowid as number;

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
      INSERT INTO book_source_filesystem_groups (source_id, work_key, book_id, representative_path)
      VALUES (?, ?, ?, ?)
    `).run(sourceId, 'smoke/merge-work', mergeId, `smoke://${mergeId}.epub`);
    db.prepare(`
      INSERT INTO book_file_metadata (source_id, file_path, book_id, extractor, field_provenance)
      VALUES (?, ?, ?, 'epub', '{}')
    `).run(sourceId, `smoke://${mergeId}.epub`, mergeId);
    db.prepare(`
      INSERT INTO user_reading_list (user_id, book_id, status, created_at, updated_at)
      VALUES (1, ?, 'want_to_read', ?, ?)
    `).run(keepId, now - 10, now - 10);
    db.prepare(`
      INSERT INTO user_reading_list (user_id, book_id, status, created_at, updated_at)
      VALUES (1, ?, 'reading', ?, ?)
    `).run(mergeId, now, now);
    db.prepare(`
      INSERT INTO reading_progress (user_id, book_id, location_cfi, fraction, last_read_at)
      VALUES (1, ?, 'keep-cfi', 0.2, ?)
    `).run(keepId, now - 10);
    db.prepare(`
      INSERT INTO reading_progress (user_id, book_id, location_cfi, fraction, last_read_at)
      VALUES (1, ?, 'merge-cfi', 0.7, ?)
    `).run(mergeId, now);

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
    const movedFilesystemGroup = (db.prepare(`
      SELECT book_id FROM book_source_filesystem_groups
      WHERE source_id = ? AND work_key = ?
    `).get(sourceId, 'smoke/merge-work') as { book_id: number } | undefined)?.book_id;
    assertSmoke(movedFilesystemGroup === keepId, 'dedup merge did not retain the filesystem work identity');
    const movedObservation = (db.prepare(`
      SELECT book_id FROM book_file_metadata
      WHERE source_id = ? AND file_path = ?
    `).get(sourceId, `smoke://${mergeId}.epub`) as { book_id: number } | undefined)?.book_id;
    assertSmoke(movedObservation === keepId, 'dedup merge did not move file metadata observations');
    const mergeEvent = db.prepare(`
      SELECT reason, files_moved FROM book_merge_events
      WHERE kept_book_id = ? AND merged_book_id = ?
      ORDER BY id DESC LIMIT 1
    `).get(keepId, mergeId) as { reason: string; files_moved: number } | undefined;
    assertSmoke(
      mergeEvent?.reason === 'manual' && mergeEvent.files_moved === 1,
      'dedup merge did not record an audit event',
    );

    const mergedMetadata = db.prepare(`
      SELECT isbn, year, pages, cover_path, data_quality
      FROM books WHERE id = ?
    `).get(keepId) as {
      isbn: string | null;
      year: number | null;
      pages: number | null;
      cover_path: string | null;
      data_quality: number;
    };
    assertSmoke(
      mergedMetadata.isbn === '9783161484100'
        && mergedMetadata.year === 2020
        && mergedMetadata.pages === 321
        && mergedMetadata.cover_path === '/api/covers/merge.jpg'
        && mergedMetadata.data_quality > 0,
      'dedup merge did not replace invalid scalar metadata or recalculate quality',
    );
    assertSmoke(
      db.prepare(`SELECT rowid FROM books_fts WHERE rowid = ?`).get(keepId),
      'dedup merge did not rebuild the FTS identity',
    );

    const movedReadingList = (db.prepare(`
      SELECT status FROM user_reading_list WHERE book_id = ? AND user_id = 1
    `).get(keepId) as { status: string } | undefined)?.status;
    assertSmoke(movedReadingList === 'reading', 'dedup merge did not preserve the newest reading-list status');
    const mergedProgress = db.prepare(`
      SELECT location_cfi, fraction FROM reading_progress WHERE book_id = ? AND user_id = 1
    `).get(keepId) as { location_cfi: string | null; fraction: number | null } | undefined;
    assertSmoke(
      mergedProgress?.location_cfi === 'merge-cfi' && mergedProgress.fraction === 0.7,
      'dedup merge did not preserve the furthest and newest reading progress',
    );

    // The duplicate-review queue works with connected filesystem components,
    // persists a "keep separate" decision, and batch-merges every card in an
    // accepted component inside one transaction.
    const insertReviewBook = (
      title: string,
      author: string,
      suffix: string,
      languageId: number | null = null,
      md5: string | null = null,
      year: number | null = null,
      isbn: string | null = null,
    ): number => {
      const bookId = db.prepare(`
        INSERT INTO books (
          title, author, language_id, year, isbn, date_added, library_id, primary_source_id, title_sort, author_sort
        ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
      `).run(title, author, languageId, year, isbn, now, sourceId, title.toLowerCase(), author.toLowerCase()).lastInsertRowid as number;
      db.prepare(`
        INSERT INTO book_files (book_id, source_id, format, file_path, file_size, md5, is_primary, created_at)
        VALUES (?, ?, ?, ?, 100, ?, 1, ?)
      `).run(bookId, sourceId, suffix.split('.').pop() || 'epub', `fs://${sourceId}/queue/${suffix}`, md5, now);
      return bookId;
    };
    const safeReviewIds = [
      insertReviewBook('Smoke queue safe', 'Queue Author', 'safe.epub'),
      insertReviewBook('Smoke queue safe', 'Queue Author', 'safe.fb2'),
    ];
    const languageOne = db.prepare(`INSERT INTO enum_languages (code) VALUES ('smoke-q-one')`).run().lastInsertRowid as number;
    const languageTwo = db.prepare(`INSERT INTO enum_languages (code) VALUES ('smoke-q-two')`).run().lastInsertRowid as number;
    const languageOnlyReviewIds = [
      insertReviewBook('Smoke queue language', 'Queue Author', 'language-only.epub', languageOne),
      insertReviewBook('Smoke queue language', 'Queue Author', 'language-only.fb2', languageTwo),
    ];
    const blockedReviewIds = [
      insertReviewBook('Smoke queue том 1', 'Queue Author', 'blocked.epub', languageOne),
      insertReviewBook('Smoke queue том 2', 'Queue Author', 'blocked.fb2', languageTwo),
    ];
    const mergeReviewIds = [
      insertReviewBook('Smoke queue merge', 'Queue Author', 'merge.epub'),
      insertReviewBook('Smoke queue merge', 'Queue Author', 'merge.fb2'),
      insertReviewBook('Smoke queue merge', 'Queue Author', 'merge.pdf'),
    ];
    const exactIdentityReviewIds = [
      insertReviewBook('Smoke short filename', '', 'exact/short-name.pdf', null, '11111111111111111111111111111111'),
      insertReviewBook('Smoke canonical title', 'Queue Author', 'exact/canonical-title.epub', null, '11111111111111111111111111111111'),
    ];
    const physicalReviewIds = [
      insertReviewBook('Smoke physical legacy title', 'Queue Author', 'physical/legacy.epub'),
      insertReviewBook('Smoke physical canonical title', 'Queue Author', 'physical/canonical.fb2'),
    ];
    const canonicalIsbnReviewIds = [
      insertReviewBook('Smoke canonical ISBN', 'Queue Author', 'isbn/first.epub', null, null, 2018, '1-61729-331-8'),
      insertReviewBook('Smoke canonical ISBN', 'Queue Author', 'isbn/second.pdf', null, null, 2018, '978-1-61729-331-3'),
    ];
    const bibliographicReviewIds = [
      insertReviewBook('Smoke bibliographic match', 'Queue Author', 'bibliographic/first.epub', languageOne, null, 2024),
      insertReviewBook('Smoke bibliographic match', 'Queue Author', 'bibliographic/second.pdf', languageOne, null, 2024),
    ];
    const insertPhysicalIdentity = db.prepare(`
      INSERT INTO book_file_identities (
        source_id, file_path, storage_key, relative_path_key, book_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    insertPhysicalIdentity.run(
      sourceId, `fs://${sourceId}/queue/physical/legacy.epub`, 'smoke-physical-storage', 'shared/review-book.epub',
      physicalReviewIds[0], now, now,
    );
    insertPhysicalIdentity.run(
      sourceId, `fs://${sourceId}/queue/physical/canonical.fb2`, 'smoke-physical-storage', 'shared/review-book.epub',
      physicalReviewIds[1], now, now,
    );
    const queueRefresh = duplicateReviewService.refreshFilesystemWorkQueue();
    assertSmoke(queueRefresh.discovered >= 8, 'duplicate-review queue did not discover every conflict component');
    const queueCandidates = duplicateReviewService.listCandidates({ status: 'open', limit: 100 }).candidates;
    const findQueueCandidate = (ids: number[]) => queueCandidates.find(candidate =>
      ids.every(id => candidate.bookIds.includes(id)) && candidate.bookIds.length === ids.length,
    );
    const safeCandidate = findQueueCandidate(safeReviewIds);
    const languageOnlyCandidate = findQueueCandidate(languageOnlyReviewIds);
    const blockedCandidate = findQueueCandidate(blockedReviewIds);
    const mergeCandidate = findQueueCandidate(mergeReviewIds);
    const exactIdentityCandidate = findQueueCandidate(exactIdentityReviewIds);
    const physicalReviewCandidate = findQueueCandidate(physicalReviewIds);
    const canonicalIsbnCandidate = findQueueCandidate(canonicalIsbnReviewIds);
    const bibliographicCandidate = findQueueCandidate(bibliographicReviewIds);
    assertSmoke(safeCandidate?.status === 'auto_ready', 'consistent filesystem duplicates were not marked auto-ready');
    assertSmoke(languageOnlyCandidate?.status === 'auto_ready' && languageOnlyCandidate.blockers.length === 0,
      'different languages incorrectly blocked an otherwise safe duplicate candidate');
    assertSmoke(blockedCandidate?.status === 'blocked' && blockedCandidate.blockers.some(blocker => blocker.includes('номера томов')),
      'conflicting volume evidence did not block automated merge');
    assertSmoke(mergeCandidate?.status === 'auto_ready', 'connected three-card component was not marked auto-ready');
    assertSmoke(
      exactIdentityCandidate?.kind === 'exact_identity_conflict'
        && exactIdentityCandidate.status === 'auto_ready'
        && exactIdentityCandidate.evidence.automaticReason === 'same_content_hash',
      'matching MD5 files from different work keys were not queued as an auto-ready conflict',
    );
    assertSmoke(
      physicalReviewCandidate?.status === 'review'
        && physicalReviewCandidate.confidence === 100
        && physicalReviewCandidate.evidence.titleMismatch,
      'same physical file with conflicting titles was not queued for high-confidence review',
    );
    assertSmoke(
      canonicalIsbnCandidate?.status === 'auto_ready'
        && canonicalIsbnCandidate.evidence.automaticReason === 'same_isbn',
      'equivalent ISBN-10 and ISBN-13 values were not matched as one identity',
    );
    assertSmoke(
      bibliographicCandidate?.kind === 'bibliographic_match'
        && bibliographicCandidate.status === 'review'
        && bibliographicCandidate.confidence === 90,
      'same title and author without a strong identity was not left for manual review',
    );

    const unchangedQueueUpdatedAt = (db.prepare(`
      SELECT updated_at FROM duplicate_review_candidates WHERE id = ?
    `).get(exactIdentityCandidate!.id) as { updated_at: number }).updated_at;
    await new Promise(resolve => setTimeout(resolve, 1_100));
    duplicateReviewService.refreshQueue();
    const refreshedQueueUpdatedAt = (db.prepare(`
      SELECT updated_at FROM duplicate_review_candidates WHERE id = ?
    `).get(exactIdentityCandidate!.id) as { updated_at: number }).updated_at;
    assertSmoke(refreshedQueueUpdatedAt === unchangedQueueUpdatedAt,
      'unchanged duplicate-review candidate was rewritten during queue refresh');

    duplicateReviewService.rejectCandidate(safeCandidate!.id, 1, safeCandidate!.inputHash, 'Different editions in smoke test');
    duplicateReviewService.refreshFilesystemWorkQueue();
    const rejectedCandidate = duplicateReviewService.getCandidate(safeCandidate!.id);
    assertSmoke(rejectedCandidate?.status === 'rejected', 'duplicate-review rejection was not retained across queue refresh');

    const mergeResultFromQueue = duplicateReviewService.applyCandidate({
      candidateId: mergeCandidate!.id,
      actorId: 1,
      inputHash: mergeCandidate!.inputHash,
      keepBookId: mergeCandidate!.recommendedKeepId,
    });
    assertSmoke(mergeResultFromQueue.merges.length === 2, 'duplicate-review merge did not merge every card in the component');
    const queueMergedBooks = (db.prepare(`
      SELECT COUNT(*) AS c FROM books WHERE id IN (${mergeReviewIds.map(() => '?').join(', ')}) AND deleted_at IS NOT NULL
    `).get(...mergeReviewIds) as { c: number }).c;
    assertSmoke(queueMergedBooks === 2, 'duplicate-review batch merge was not applied atomically to all secondary cards');
    assertSmoke(duplicateReviewService.getCandidate(mergeCandidate!.id)?.status === 'applied',
      'duplicate-review merge decision was not persisted as applied');

    const duplicateReviewJob = duplicateReviewAutoApplyJobService.start(1, undefined, 'confident');
    let completedDuplicateReviewJob = adminJobService.getJob(duplicateReviewJob.id);
    const duplicateReviewDeadline = Date.now() + 15_000;
    while (
      completedDuplicateReviewJob
      && ['pending', 'running', 'cancelling'].includes(completedDuplicateReviewJob.status)
      && Date.now() < duplicateReviewDeadline
    ) {
      await new Promise(resolve => setTimeout(resolve, 100));
      completedDuplicateReviewJob = adminJobService.getJob(duplicateReviewJob.id);
    }
    assertSmoke(completedDuplicateReviewJob?.status === 'completed',
      `duplicate-review background job ended as ${completedDuplicateReviewJob?.status ?? 'missing'}: ${completedDuplicateReviewJob?.errorLog ?? ''}`);
    const duplicateReviewJobResult = completedDuplicateReviewJob.result as { applied?: number } | null;
    assertSmoke((duplicateReviewJobResult?.applied ?? 0) >= 3,
      'duplicate-review high-confidence job did not apply all eligible candidates');
    assertSmoke(duplicateReviewService.getCandidate(physicalReviewCandidate!.id)?.status === 'applied',
      'duplicate-review high-confidence job did not apply a review candidate above 90%');
    assertSmoke(duplicateReviewService.getCandidate(bibliographicCandidate!.id)?.status === 'review',
      'title+author-only candidate was incorrectly included in the >90% automatic batch');
    const confidentDecision = db.prepare(`
      SELECT action FROM duplicate_review_decisions
      WHERE candidate_id = ?
      ORDER BY id DESC
      LIMIT 1
    `).get(physicalReviewCandidate!.id) as { action: string } | undefined;
    assertSmoke(confidentDecision?.action === 'confident_merged',
      'duplicate-review high-confidence merge was not recorded distinctly in the audit log');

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

    const legacyLibrary = libraryService.create({
      name: 'Smoke legacy storage library', slug: 'smoke-legacy-storage', sortOrder: 999,
    });
    const legacyBooksDir = join(process.env.DATA_DIR!, 'books', 'legacy-user');
    const legacyFilePath = join(legacyBooksDir, 'Legacy storage book.fb2');
    mkdirSync(legacyBooksDir, { recursive: true });
    writeFileSync(legacyFilePath, '<FictionBook/>');
    const legacyStorageBook = bookService.create({
      title: 'Legacy storage book',
      author: 'Smoke legacy author',
      libraryId: legacyLibrary.id,
    });
    bookFileService.create({
      bookId: legacyStorageBook.id!,
      sourceId,
      format: 'fb2',
      filePath: legacyFilePath,
      fileSize: 16,
      md5: null,
      fileMtime: null,
      isPrimary: true,
    });
    const legacyMigration = await adminStorageService.migrateLegacyStorage();
    assertSmoke('migrated' in legacyMigration && legacyMigration.migrated === 1,
      'legacy storage migration did not move the expected book');
    const defaultLibraryId = (db.prepare(`
      SELECT id FROM libraries ORDER BY sort_order ASC, id ASC LIMIT 1
    `).get() as { id: number }).id;
    const migratedLegacyBook = bookService.findById(legacyStorageBook.id!);
    const migratedLegacyFile = bookFileService.getPrimary(legacyStorageBook.id!);
    assertSmoke(migratedLegacyBook?.libraryId === defaultLibraryId,
      'legacy storage migration did not assign the default library');
    assertSmoke(
      migratedLegacyFile && existsSync(migratedLegacyFile.filePath) && !migratedLegacyFile.filePath.startsWith(legacyBooksDir),
      'legacy storage migration did not update the primary file path',
    );

    const storageLibrary = libraryService.create({
      name: 'Smoke clear library', slug: 'smoke-clear-library', sortOrder: 999,
    });
    const storageBookOne = bookService.create({
      title: 'Smoke clear one',
      libraryId: storageLibrary.id,
      authors: ['Smoke clear author'],
      genres: ['Smoke clear genre'],
      tags: ['Smoke clear tag'],
      series: 'Smoke clear series',
    });
    const storageBookTwo = bookService.create({
      title: 'Smoke clear two',
      libraryId: storageLibrary.id,
    });
    db.prepare(`
      INSERT INTO book_files (book_id, source_id, format, file_path, file_size, is_primary, created_at)
      VALUES (?, ?, 'epub', 'smoke://clear-one.epub', 1, 1, ?)
    `).run(storageBookOne.id, sourceId, now);
    db.prepare(`
      INSERT INTO user_reading_list (user_id, book_id, status, created_at, updated_at)
      VALUES (1, ?, 'read', ?, ?)
    `).run(storageBookOne.id, now, now);
    bookService.getFiltersMeta(storageLibrary.id);

    const untouchedFilterLibrary = libraryService.create({
      name: 'Smoke untouched filter cache', slug: 'smoke-untouched-filter-cache', sortOrder: 999,
    });
    db.prepare(`
      INSERT INTO library_filter_cache
        (library_id, genres_json, genre_groups_json, author_count, series_count, tag_count, book_count, computed_at)
      VALUES (?, '[]', '[]', 0, 0, 0, 777, unixepoch())
    `).run(untouchedFilterLibrary.id);
    bookService.recomputeFilterCache([storageLibrary.id]);
    const untouchedBookCount = (db.prepare(`
      SELECT book_count FROM library_filter_cache WHERE library_id = ?
    `).get(untouchedFilterLibrary.id) as { book_count: number }).book_count;
    assertSmoke(untouchedBookCount === 777,
      'scoped filter cache recompute rewrote an unaffected library');

    const clearResult = adminStorageService.clearLibraryBooks(storageLibrary.id);
    assertSmoke(clearResult.deleted === 2, 'admin storage clear returned an incorrect book count');
    const storageBookIds = [storageBookOne.id, storageBookTwo.id];
    const storagePlaceholders = storageBookIds.map(() => '?').join(', ');
    for (const table of ['books', 'book_authors', 'book_series', 'book_files', 'user_reading_list']) {
      const count = (db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE ${table === 'books' ? 'id' : 'book_id'} IN (${storagePlaceholders})`)
        .get(...storageBookIds) as { c: number }).c;
      assertSmoke(count === 0, `admin storage clear left rows in ${table}`);
    }
    const ftsRows = (db.prepare(`
      SELECT COUNT(*) AS c FROM books_fts WHERE rowid IN (${storagePlaceholders})
    `).get(...storageBookIds) as { c: number }).c;
    assertSmoke(ftsRows === 0, 'admin storage clear left stale FTS rows');
    const staleFilterCache = (db.prepare(`
      SELECT COUNT(*) AS c FROM library_filter_cache WHERE library_id = ?
    `).get(storageLibrary.id) as { c: number }).c;
    assertSmoke(staleFilterCache === 0, 'admin storage clear did not invalidate filter metadata cache');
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
        'duplicate_review_candidates',
        'duplicate_review_decisions',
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
    // SQLite can release a file-backed temporary index a few milliseconds
    // after close() on Windows. Let Node retry this disposable test directory.
    rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
