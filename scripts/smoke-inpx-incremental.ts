#!/usr/bin/env tsx

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const FIELD_SEPARATOR = '\x04';

function inpxLine(params: { id: string; title: string; file: string; series?: string; rate?: number }): string {
  return [
    'Иванов,Иван,',
    'sf',
    params.title,
    params.series ?? '',
    params.series ? '1' : '0',
    params.file,
    '100',
    params.id,
    '0',
    'fb2',
    '2026-01-01',
    'ru',
    String(params.rate ?? 0),
    '',
    '2026',
    'smoke',
    '1',
  ].join(FIELD_SEPARATOR);
}

async function writeInpx(path: string, entries: Record<string, string[]>): Promise<void> {
  const { BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter('application/zip'));
  for (const [entryName, lines] of Object.entries(entries)) {
    await writer.add(entryName, new TextReader(`${lines.join('\n')}\n`));
  }
  const blob = await writer.close();
  writeFileSync(path, Buffer.from(await blob.arrayBuffer()));
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'book-lib-inpx-delta-'));
  const dataDir = join(root, 'data');
  const archivesDir = join(root, 'archives');
  const dbPath = join(dataDir, 'library.db');
  const inpxPath = join(root, 'sample.inpx');
  const annotationSourceDir = join(root, 'annotation-source');
  const annotationEtcDir = join(archivesDir, 'etc');
  const reviewsDir = join(annotationEtcDir, 'reviews');
  const reviewSourceDir = join(root, 'review-source');
  const authorsDir = join(annotationEtcDir, 'authors');
  const authorsSourceDir = join(root, 'authors-source');
  const authorPicturesDir = join(authorsDir, 'pictures');
  const authorPicturesSourceDir = join(root, 'author-pictures-source');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(archivesDir, { recursive: true });
  mkdirSync(annotationSourceDir, { recursive: true });
  mkdirSync(annotationEtcDir, { recursive: true });
  mkdirSync(reviewsDir, { recursive: true });
  mkdirSync(reviewSourceDir, { recursive: true });
  mkdirSync(authorsDir, { recursive: true });
  mkdirSync(authorsSourceDir, { recursive: true });
  mkdirSync(authorPicturesDir, { recursive: true });
  mkdirSync(authorPicturesSourceDir, { recursive: true });

  process.env.DATA_DIR = dataDir;
  process.env.DATABASE_PATH = dbPath;

  try {
    writeFileSync(
      join(annotationSourceDir, 'part-1.zip'),
      '<root><file name="1.fb2"><p>Подробная аннотация первой книги для проверки ленивой загрузки метаданных из архива INPX.</p></file></root>',
    );
    writeFileSync(
      join(annotationSourceDir, 'part-2.zip'),
      '<root><file name="2.fb2"><p>Подробная аннотация второй книги для проверки выборочной обработки нового раздела INPX.</p></file></root>',
    );
    const { path7za } = await import('7zip-bin');
    execFileSync(path7za, [
      'a', '-bd', '-y', join(annotationEtcDir, 'annotations.7z'),
      'part-1.zip', 'part-2.zip',
    ], { cwd: annotationSourceDir, stdio: 'ignore' });
    const { BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js');
    const ratingsWriter = new ZipWriter(new BlobWriter('application/zip'));
    await ratingsWriter.add('books.json', new TextReader(JSON.stringify([{
      count: 2, sum: 9, folder: 'part-1.7z', file: '1.fb2',
    }])));
    const ratingsBlob = await ratingsWriter.close();
    writeFileSync(join(reviewsDir, 'additional.zip'), Buffer.from(await ratingsBlob.arrayBuffer()));
    writeFileSync(join(reviewSourceDir, 'part-1.7z#1.fb2'), JSON.stringify([{
      name: 'reader', text: 'Полезный отзыв', time: '2026-07-01 12:00:00', rating: 4,
    }]));
    execFileSync(path7za, [
      'a', '-bd', '-y', join(reviewsDir, '202607.7z'), 'part-1.7z#1.fb2',
    ], { cwd: reviewSourceDir, stdio: 'ignore' });
    writeFileSync(join(root, 'compilations.json'), JSON.stringify([{
      folder: 'part-1.7z', file: '1.fb2', covered: true,
      compilation: [{ folder: 'part-1.7z', file: '1.fb2', part: 0 }],
    }]));
    execFileSync(path7za, [
      'a', '-bd', '-y', join(annotationEtcDir, 'compilations.7z'), 'compilations.json',
    ], { cwd: root, stdio: 'ignore' });
    const authorHash = createHash('md5').update('иванов иван').digest('hex');
    writeFileSync(join(authorsSourceDir, authorHash), '<p>Биография автора</p>');
    execFileSync(path7za, [
      'a', '-bd', '-y', join(authorsDir, '0.7z'), authorHash,
    ], { cwd: authorsSourceDir, stdio: 'ignore' });
    const authorPictureFolder = join(authorPicturesSourceDir, authorHash);
    mkdirSync(authorPictureFolder, { recursive: true });
    writeFileSync(
      join(authorPictureFolder, '0123456789abcdef0123456789abcdef.jpg'),
      Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2Y3sAAAAASUVORK5CYII=', 'base64'),
    );
    execFileSync(path7za, [
      'a', '-bd', '-y', join(authorPicturesDir, '0.zip'),
      `${authorHash}\\0123456789abcdef0123456789abcdef.jpg`,
    ], { cwd: authorPicturesSourceDir, stdio: 'ignore' });

    await writeInpx(inpxPath, {
      'part-1.inp': [inpxLine({ id: '1', title: 'Первая книга', file: '1' })],
    });
    await import('./create-db');

    const { getDb, closeDb } = await import('../src/libs/database');
    const { sourceService } = await import('../src/services/sourceService');
    const { ImportJobRunner } = await import('../src/services/import/importJobRunner');
    const { bookDetailsService } = await import('../src/services/bookDetailsService');
    const { authorService } = await import('../src/services/authorService');
    const { authorPhotoService } = await import('../src/services/authorPhotoService');
    const { acquireCatalogWriteLease } = await import('../src/services/import/catalogWriteLock');
    const {
      InpxImporter,
      INPX_PIPELINE_VERSION,
    } = await import('../src/services/importers/inpxImporter');

    const db = getDb();
    const source = sourceService.create('inpx', 'Incremental INPX smoke', {
      inpx_file: inpxPath,
      archives_path: archivesDir,
      import_author_pictures: true,
    }).source;
    assert(source, 'failed to create INPX source');

    const runner = new ImportJobRunner();
    const runIncremental = async () => {
      const job = sourceService.createJob(source.id);
      const lease = acquireCatalogWriteLease(db, job.id);
      assert(lease.acquired, 'failed to acquire catalog write lease');
      return runner.run(source.id, { jobId: job.id, incremental: true });
    };

    const first = await runIncremental();
    assert.equal(first.status, 'completed');
    assert.equal(first.added, 1);
    assert.equal(first.processedItems, 1);
    assert.equal(sourceService.getInpxCache(source.id).length, 1);
    assert.deepEqual(
      db.prepare(`SELECT rating, rating_count AS ratingCount, rating_origin AS origin FROM books WHERE title = 'Первая книга'`).get(),
      { rating: 4.5, ratingCount: 2, origin: 'inpx-additional' },
    );
    assert.equal((db.prepare(`SELECT COUNT(*) AS count FROM book_reviews`).get() as { count: number }).count, 1);
    assert.deepEqual(
      db.prepare(`SELECT reviewer, rating FROM book_reviews`).get(),
      { reviewer: 'reader', rating: 4 },
    );
    assert.equal((db.prepare(`SELECT COUNT(*) AS count FROM inpx_compilations`).get() as { count: number }).count, 1);
    assert.equal(
      (db.prepare(`SELECT COUNT(*) AS count FROM inpx_author_profiles WHERE author_id IS NOT NULL`)
        .get() as { count: number }).count,
      1,
    );
    assert.equal(
      (db.prepare(`SELECT COUNT(*) AS count FROM inpx_author_assets WHERE author_id IS NOT NULL`)
        .get() as { count: number }).count,
      1,
    );
    assert.equal(
      (db.prepare(`SELECT description FROM books WHERE title = 'Первая книга'`).get() as { description: string }).description,
      'Подробная аннотация первой книги для проверки ленивой загрузки метаданных из архива INPX.',
    );
    const firstBookId = (db.prepare(`SELECT id FROM books WHERE title = 'Первая книга'`).get() as { id: number }).id;
    const firstDetails = bookDetailsService.getDetails(firstBookId);
    assert.equal(firstDetails.inpxRecords.length, 1);
    assert.equal(firstDetails.externalRatings.length, 1);
    assert.equal(firstDetails.reviews[0]?.rating, 4);
    assert.equal(firstDetails.reviews.length, 1);
    assert.equal(firstDetails.compilations.length, 1);
    assert.equal(firstDetails.authorProfiles.length, 1);
    assert.equal(firstDetails.authorAssets.length, 1);
    const authorRow = db.prepare(`
      SELECT author.id, book.library_id AS libraryId
      FROM enum_authors author
      JOIN book_authors link ON link.author_id = author.id
      JOIN books book ON book.id = link.book_id
      WHERE book.id = ?
      LIMIT 1
    `).get(firstBookId) as { id: number; libraryId: number };
    const authorProfile = authorService.getProfile(authorRow.id, authorRow.libraryId);
    assert.equal(authorProfile?.name, 'Иванов Иван');
    assert.equal(authorProfile?.biography, 'Биография автора');
    assert.equal(authorProfile?.bookCount, 1);
    assert.equal(authorProfile?.photos.length, 1);
    const authorPhoto = await authorPhotoService.read(authorRow.id, 0);
    assert.equal(authorPhoto?.contentType, 'image/png');
    assert((authorPhoto?.data.length ?? 0) > 0);

    const unchanged = await runIncremental();
    assert.equal(unchanged.status, 'completed');
    assert.equal(unchanged.processedItems, 0);
    assert.equal(unchanged.currentStage, 'Изменений нет');

    await writeInpx(inpxPath, {
      'part-1.inp': [inpxLine({ id: '1', title: 'Первая книга', file: '1' })],
      'part-2.inp': [inpxLine({ id: '2', title: 'Вторая книга', file: '2' })],
    });
    const appended = await runIncremental();
    assert.equal(appended.status, 'completed');
    assert.equal(appended.added, 1);
    assert.equal(appended.processedItems, 1, 'unchanged .inp was decompressed/imported again');
    assert.equal(sourceService.getInpxCache(source.id).length, 2);
    assert.equal(
      (db.prepare(`SELECT description FROM books WHERE title = 'Вторая книга'`).get() as { description: string }).description,
      'Подробная аннотация второй книги для проверки выборочной обработки нового раздела INPX.',
    );

    await writeInpx(inpxPath, {
      'part-1.inp': [
        inpxLine({ id: '1', title: 'Первая книга', file: '1' }),
        inpxLine({ id: '3', title: 'Третья книга', file: '3' }),
      ],
      'part-2.inp': [inpxLine({ id: '2', title: 'Вторая книга', file: '2' })],
    });
    const changedEntry = await runIncremental();
    assert.equal(changedEntry.status, 'completed');
    assert.equal(changedEntry.added, 1);
    assert.equal(changedEntry.duplicates, 0);
    assert.equal(
      changedEntry.processedItems,
      1,
      'an unchanged record inside the changed .inp was imported again',
    );

    const linkedBooks = (db.prepare(`
      SELECT COUNT(DISTINCT book_id) AS count FROM book_files WHERE source_id = ?
    `).get(source.id) as { count: number }).count;
    assert.equal(linkedBooks, 3);
    assert.equal(
      (db.prepare(`SELECT COUNT(*) AS count FROM book_source_inpx_records WHERE source_id = ?`)
        .get(source.id) as { count: number }).count,
      3,
      'exact INPX aliases were not retained',
    );
    assert.equal(sourceService.findById(source.id)?.totalBooks, 3);

    const cacheRows = sourceService.getInpxCache(source.id);
    assert(cacheRows.every((row) => row.entryCrc32 != null), 'cache lacks central-directory CRC32');
    assert(cacheRows.every((row) => row.pipelineVersion > 0), 'cache lacks pipeline version');

    // A parser/data-pipeline upgrade must replay unchanged archive entries.
    // Otherwise fixes such as LIBRATE support would never reach existing DBs.
    db.prepare(`
      UPDATE inpx_inp_cache
      SET pipeline_version = ?
      WHERE source_id = ? AND inp_filename = 'part-2'
    `).run(INPX_PIPELINE_VERSION - 1, source.id);
    const importer = new InpxImporter();
    const pipelinePlan = await importer.prepareScan(source.id, source.config, { incremental: true });
    assert.equal(pipelinePlan.entries.length, 1);
    assert.equal(pipelinePlan.entries[0].manifest.filename, 'part-2');
    assert.equal(pipelinePlan.entries[0].reason, 'pipeline');
    db.prepare(`
      UPDATE inpx_inp_cache
      SET pipeline_version = ?
      WHERE source_id = ? AND inp_filename = 'part-2'
    `).run(INPX_PIPELINE_VERSION, source.id);

    // Existing installations have SHA-256 hashes but no ZIP CRC metadata.
    // Their payload is verified once without yielding/importing the books.
    db.prepare(`
      UPDATE inpx_inp_cache
      SET entry_crc32 = NULL, uncompressed_size = NULL, pipeline_version = 0
      WHERE source_id = ? AND inp_filename = 'part-2'
    `).run(source.id);
    const legacyPlan = await importer.prepareScan(source.id, source.config, { incremental: true });
    assert.equal(legacyPlan.entries.length, 0);
    assert.equal(legacyPlan.verifiedLegacyEntries, 1);
    assert.equal(legacyPlan.preflightCheckpoints?.length, 1);
    assert.equal(legacyPlan.isEmpty, true);
    const verifiedLegacy = await runIncremental();
    assert.equal(verifiedLegacy.status, 'completed');
    assert.equal(verifiedLegacy.processedItems, 0);
    assert.equal((await importer.prepareScan(source.id, source.config, { incremental: true })).isEmpty, true);

    // A legacy hash mismatch must be resolved before mode selection. It also
    // forces an exact INPX duplicate through the metadata fast path once, as
    // happens while record_hash is backfilled after migration.
    const part2Book = db.prepare(`
      SELECT book_id AS bookId FROM book_source_inpx
      WHERE source_id = ? AND lib_id = '2'
    `).get(source.id) as { bookId: number };
    db.prepare(`UPDATE books SET updated_at = 123 WHERE id = ?`).run(part2Book.bookId);
    db.prepare(`UPDATE book_source_inpx SET record_hash = NULL WHERE book_id = ? AND source_id = ?`)
      .run(part2Book.bookId, source.id);
    db.prepare(`UPDATE book_source_inpx_records SET record_hash = NULL WHERE book_id = ? AND source_id = ?`)
      .run(part2Book.bookId, source.id);
    db.prepare(`
      UPDATE inpx_inp_cache
      SET content_hash = 'legacy-mismatch', entry_crc32 = NULL,
          uncompressed_size = NULL, pipeline_version = 0
      WHERE source_id = ? AND inp_filename = 'part-2'
    `).run(source.id);
    const backfill = await runIncremental();
    assert.equal(backfill.status, 'completed');
    assert.equal(backfill.processedItems, 1);
    assert.equal(backfill.duplicates, 1);
    assert.equal(
      (db.prepare(`SELECT updated_at FROM books WHERE id = ?`).get(part2Book.bookId) as { updated_at: number }).updated_at,
      123,
      'exact INPX no-op duplicate rewrote the canonical book row',
    );

    await writeInpx(inpxPath, {
      'part-1.inp': [
        inpxLine({ id: '1', title: 'Первая книга', file: '1' }),
        inpxLine({ id: '3', title: 'Третья книга', file: '3' }),
      ],
      'part-2.inp': [inpxLine({
        id: '2', title: 'Вторая книга', file: '2', series: 'Новая серия',
      })],
    });
    const enrichedDuplicate = await runIncremental();
    assert.equal(enrichedDuplicate.status, 'completed');
    assert.equal(enrichedDuplicate.duplicates, 1);
    assert.equal(
      (db.prepare(`
        SELECT es.name
        FROM book_series bs JOIN enum_series es ON es.id = bs.series_id
        WHERE bs.book_id = ?
      `).get(part2Book.bookId) as { name: string }).name,
      'Новая серия',
      'exact INPX fast path discarded improved series metadata',
    );
    assert.match(
      (db.prepare(`SELECT series_text AS seriesText FROM books_fts WHERE rowid = ?`)
        .get(part2Book.bookId) as { seriesText: string }).seriesText,
      /Новая серия/,
      'exact INPX fast path did not refresh FTS after an identity change',
    );

    await writeInpx(inpxPath, {
      'part-1.inp': [
        inpxLine({ id: '1', title: 'Первая книга', file: '1' }),
        inpxLine({ id: '3', title: 'Третья книга', file: '3' }),
      ],
      'part-2.inp': [inpxLine({
        id: '2', title: 'Вторая книга', file: '2', series: 'Новая серия', rate: 4,
      })],
    });
    const ratingSync = await runIncremental();
    assert.equal(ratingSync.status, 'completed');
    assert.deepEqual(
      db.prepare(`
        SELECT rating, rating_origin AS origin, rating_source_key AS sourceKey
        FROM books WHERE id = ?
      `).get(part2Book.bookId),
      { rating: 4, origin: 'inpx', sourceKey: JSON.stringify(['part-2', '2']) },
      'changed INPX rating was not synchronized',
    );

    // A second INPX alias of the same canonical book must not take ownership
    // of an explicitly selected source record merely because it has a rating.
    db.prepare(`
      UPDATE books SET rating = NULL, rating_count = NULL,
        rating_source_id = NULL, rating_origin = NULL
      WHERE id = ?
    `).run(part2Book.bookId);
    await writeInpx(inpxPath, {
      'part-1.inp': [
        inpxLine({ id: '1', title: 'Первая книга', file: '1' }),
        inpxLine({ id: '3', title: 'Третья книга', file: '3' }),
        inpxLine({ id: '2-alias', title: 'Вторая книга', file: '2-alias', rate: 5 }),
      ],
      'part-2.inp': [inpxLine({
        id: '2', title: 'Вторая книга', file: '2', series: 'Новая серия', rate: 4,
      })],
    });
    await runIncremental();
    assert.deepEqual(
      db.prepare(`SELECT rating, rating_source_key AS sourceKey FROM books WHERE id = ?`)
        .get(part2Book.bookId),
      { rating: null, sourceKey: JSON.stringify(['part-2', '2']) },
      'a duplicate INPX alias replaced the selected rating source record',
    );

    await writeInpx(inpxPath, {
      'part-1.inp': [
        inpxLine({ id: '1', title: 'Первая книга', file: '1' }),
        inpxLine({ id: '3', title: 'Третья книга', file: '3' }),
        inpxLine({ id: '2-alias', title: 'Вторая книга', file: '2-alias', rate: 5 }),
      ],
      'part-2.inp': [inpxLine({
        id: '2', title: 'Вторая книга', file: '2', series: 'Новая серия', rate: 3,
      })],
    });
    await runIncremental();
    assert.equal(
      (db.prepare(`SELECT rating FROM books WHERE id = ?`).get(part2Book.bookId) as { rating: number }).rating,
      3,
      'the selected INPX source record no longer synchronized its rating',
    );

    db.prepare(`
      UPDATE books
      SET rating = 5, rating_is_manual = 1, rating_source_id = NULL, rating_origin = 'manual'
      WHERE id = ?
    `).run(part2Book.bookId);
    await writeInpx(inpxPath, {
      'part-1.inp': [
        inpxLine({ id: '1', title: 'Первая книга', file: '1' }),
        inpxLine({ id: '3', title: 'Третья книга', file: '3' }),
        inpxLine({ id: '2-alias', title: 'Вторая книга', file: '2-alias', rate: 5 }),
      ],
      'part-2.inp': [inpxLine({
        id: '2', title: 'Вторая книга', file: '2', series: 'Новая серия', rate: 2,
      })],
    });
    await runIncremental();
    assert.deepEqual(
      db.prepare(`SELECT rating, rating_origin AS origin FROM books WHERE id = ?`).get(part2Book.bookId),
      { rating: 5, origin: 'manual' },
      'manual rating was overwritten by an INPX replay',
    );

    const legacyBook = db.prepare(`SELECT id FROM books WHERE title = 'Третья книга'`).get() as { id: number };
    db.prepare(`
      UPDATE books
      SET rating = 4, rating_source_id = ?, rating_origin = 'inpx-legacy',
        rating_is_manual = 0, rating_source_key = NULL
      WHERE id = ?
    `).run(source.id, legacyBook.id);
    const legacyFinalize = await runIncremental();
    assert.equal(legacyFinalize.status, 'completed');
    assert.deepEqual(
      db.prepare(`SELECT rating, rating_origin AS origin FROM books WHERE id = ?`).get(legacyBook.id),
      { rating: null, origin: null },
      'obsolete legacy INPX rating survived a complete cache-valid replay',
    );

    db.prepare(`
      UPDATE inpx_inp_cache
      SET content_hash = 'large-legacy-mismatch', book_count = 200001,
          entry_crc32 = NULL, uncompressed_size = NULL, pipeline_version = 0
      WHERE source_id = ? AND inp_filename = 'part-2'
    `).run(source.id);
    const bulkLegacyPlan = await importer.prepareScan(source.id, source.config, { incremental: true });
    assert.equal(bulkLegacyPlan.entries.length, 1);
    assert.equal(bulkLegacyPlan.entries[0].reason, 'changed');
    assert.equal(bulkLegacyPlan.changedLegacyEntries, 1);
    assert.equal(bulkLegacyPlan.mode, 'bulk', 'large legacy mismatch was misclassified as delta');

    // Scoped imports must never advance the canonical cache because omitted
    // rows may be requested by a later unfiltered update.
    const partialPlan = await importer.prepareScan(source.id, source.config, {
      incremental: true,
      limit: 1,
    });
    assert.equal(partialPlan.cacheEnabled, false);
    let partialCheckpoints = 0;
    let partialBooks = 0;
    for await (const book of importer.scan(source.id, source.config, {
      incremental: true,
      limit: 1,
      onCheckpoint: async () => { partialCheckpoints++; },
    }, partialPlan)) {
      assert(book);
      partialBooks++;
    }
    assert.equal(partialBooks, 1);
    assert.equal(partialCheckpoints, 0);

    const titleIndex = db.prepare(`
      SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_books_titlesort'
    `).get();
    assert(titleIndex, 'delta import dropped a catalog list index');

    const duplicateLogPath = join(root, 'bounded-duplicates.log');
    const { DupLogger } = await import('../src/services/import/dupLogger');
    const duplicateLogger = new DupLogger(duplicateLogPath);
    const sampleBook = {
      title: 'Повтор', authors: ['Автор'], format: 'fb2', filePath: 'sample.fb2',
      sourceMetadata: { libId: '2', folder: 'part-2' },
    };
    for (let index = 0; index < 5000; index++) {
      duplicateLogger.log(sampleBook, { bookId: 1, title: 'Повтор', reason: 'inpx_lib_id' });
      duplicateLogger.log(sampleBook, { bookId: 1, title: 'Повтор', reason: 'title_author' });
    }
    assert.equal(duplicateLogger.finish(), 10000);
    assert(statSync(duplicateLogPath).size < 512 * 1024, 'duplicate sample log is not bounded');
    const duplicateLog = readFileSync(duplicateLogPath, 'utf-8');
    assert.match(duplicateLog, /Одинаковый LibId в INPX: 5.000/);
    assert.match(duplicateLog, /Совпадение названия и автора: 5.000/);

    closeDb();
    console.log('[inpx-incremental-smoke] ok: new/changed/unchanged entries and safe scoped cache');
  } finally {
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // A failed assertion can leave the SQLite handle open on Windows. Do not
      // mask the original smoke-test error with a cleanup EPERM.
    }
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
