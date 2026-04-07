import { getDb, naturalSortKey } from '@/libs/database';
import { invalidateFiltersCache } from './bookService';
import { sanitizeYear } from './importService';
import { createHash } from 'crypto';
import { existsSync } from 'fs';
import { readInpxBuffer, extractInpxEntries } from './inpx/extractor';
import { parseInpxLine } from './inpx/parser';
import { mapGenres } from './inpx/genreMap';
import type { InpxRecord } from './inpx/types';
/** Legacy INPX source shape used by this service (not exported from library types) */
interface InpxSource {
  id: number;
  libraryId: number;
  name: string;
  inpxFile: string;
  archivesPath: string;
  fileHash: string | null;
  totalBooks: number;
  collectionInfo: string | null;
  versionInfo: string | null;
  lastImportedAt: string | null;
  createdAt: string;
}

const BATCH_SIZE = 5000;

function mapSourceRow(row: any): InpxSource {
  return {
    id: row.id,
    libraryId: row.library_id,
    name: row.name,
    inpxFile: row.inpx_file,
    archivesPath: row.archives_path,
    fileHash: row.file_hash,
    totalBooks: row.total_books,
    collectionInfo: row.collection_info,
    versionInfo: row.version_info,
    lastImportedAt: row.last_imported_at,
    createdAt: row.created_at,
  };
}

function recordToHash(sourceId: number, libId: string): string {
  return createHash('sha256').update(`inpx:${sourceId}:${libId}`).digest('hex');
}

function recordToBook(record: InpxRecord, sourceId: number, libraryId: number) {
  const hash = recordToHash(sourceId, record.libId);
  const authorNames = record.authors.map((a) =>
    [a.lastName, a.firstName, a.middleName].filter(Boolean).join(' ')
  ).filter(Boolean);
  const genres = mapGenres(record.genres);
  const format = record.extension.toUpperCase();
  const filePath = `inpx://${sourceId}/${record.folder}/${record.fileName}.${record.extension}`;

  return {
    hash,
    format,
    title: record.title,
    author: authorNames[0] || null,
    authorNames,  // structured array for junction table
    series: record.series || null,
    seriesIndex: record.seriesNumber || null,
    language: record.language || null,
    filePath,
    fileSize: record.size || null,
    libraryId,
    genreNames: genres,  // structured array for junction table
    tagNames: record.keywords,  // structured array for junction table
    year: sanitizeYear(record.year),
    inpxSourceId: sourceId,
    inpxLibId: record.libId,
    inpxFolder: record.folder,
    inpxFilename: record.fileName,
    inpxInsideNo: record.insideNo || null,
    inpxSourceName: record.sourceLib || null,
    inpxRate: record.rate || null,
    dateAdded: Math.floor(Date.now() / 1000),
  };
}

type BookRow = ReturnType<typeof recordToBook>;

export const inpxImportService = {
  getSourceById(sourceId: number): InpxSource | undefined {
    const db = getDb();
    const row = db.prepare(`SELECT * FROM inpx_sources WHERE id = ?`).get(sourceId);
    return row ? mapSourceRow(row) : undefined;
  },

  getSourcesByLibrary(libraryId: number): InpxSource[] {
    const db = getDb();
    const rows = db.prepare(
      `SELECT * FROM inpx_sources WHERE library_id = ? ORDER BY created_at`
    ).all(libraryId);
    return rows.map(mapSourceRow);
  },

  createSource(libraryId: number, name: string, inpxFile: string, archivesPath: string): InpxSource {
    const db = getDb();
    const result = db.prepare(`
      INSERT INTO inpx_sources (library_id, name, inpx_file, archives_path)
      VALUES (?, ?, ?, ?)
    `).run(libraryId, name, inpxFile, archivesPath);
    return this.getSourceById(result.lastInsertRowid as number)!;
  },

  deleteSource(sourceId: number): { removed: number } {
    const db = getDb();
    const count = (db.prepare(
      `SELECT COUNT(*) as c FROM book_source_inpx WHERE source_id = ?`
    ).get(sourceId) as { c: number }).c;

    // Hard-delete books that came exclusively from this source
    db.prepare(`
      DELETE FROM books WHERE id IN (
        SELECT bsi.book_id FROM book_source_inpx bsi WHERE bsi.source_id = ?
        AND NOT EXISTS (
          SELECT 1 FROM book_source_inpx bsi2 WHERE bsi2.book_id = bsi.book_id AND bsi2.source_id != ?
        )
      )
    `).run(sourceId, sourceId);
    db.prepare(`DELETE FROM book_source_inpx WHERE source_id = ?`).run(sourceId);
    db.prepare(`DELETE FROM inpx_inp_cache WHERE source_id = ?`).run(sourceId);
    db.prepare(`DELETE FROM inpx_sources WHERE id = ?`).run(sourceId);

    return { removed: count };
  },

  async runImport(jobId: number, sourceId: number, libraryId: number, force = false): Promise<void> {
    const db = getDb();
    const source = this.getSourceById(sourceId);
    if (!source) throw new Error(`INPX source ${sourceId} not found`);

    if (!existsSync(source.inpxFile)) {
      throw new Error(`INPX file not found: ${source.inpxFile}`);
    }

    // ─── Single file read (was 3 separate reads) ─────────────────────────
    const { buffer, fileHash } = await readInpxBuffer(source.inpxFile);
    if (!force && source.fileHash === fileHash) {
      return;
    }

    const meta = { collectionInfo: null as string | null, versionInfo: null as string | null };
    const seenInpFiles = new Set<string>();
    let totalImported = 0;
    let processed = 0;

    // ─── Disable FK checks for bulk performance ──────────────────────────
    db.pragma('foreign_keys = OFF');

    try {

    // ─── Prepared statements ──────────────────────────────────────────────

    const insertBook = db.prepare(`
      INSERT OR IGNORE INTO books (
        title, author, title_sort, author_sort,
        year, date_added,
        language_id, library_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertMembership = db.prepare(
      `INSERT OR IGNORE INTO book_library_memberships (book_id, library_id) VALUES (?, ?)`
    );
    const insertBookSeries = db.prepare(
      `INSERT OR IGNORE INTO book_series (book_id, series_id, series_index, position) VALUES (?, ?, ?, 1)`
    );
    const insertBookFile = db.prepare(`
      INSERT OR IGNORE INTO book_files (book_id, source_id, format, file_path, file_size, is_primary, created_at)
      VALUES (?, ?, ?, ?, ?, 1, unixepoch())
    `);
    const insertBookSourceInpx = db.prepare(
      `INSERT OR IGNORE INTO book_source_inpx (book_id, source_id, lib_id, folder, filename, inside_no, rate) VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    const updateBookStmt = db.prepare(`
      UPDATE books SET
        title = ?, author = ?,
        year = ?,
        language_id = ?,
        updated_at = unixepoch(), deleted_at = NULL
      WHERE id = (SELECT book_id FROM book_source_inpx WHERE source_id = ? AND lib_id = ? LIMIT 1)
    `);

    const softDeleteBook = db.prepare(`
      UPDATE books SET deleted_at = unixepoch()
      WHERE id = (SELECT book_id FROM book_source_inpx WHERE source_id = ? AND lib_id = ? LIMIT 1)
        AND deleted_at IS NULL
    `);

    const upsertCache = db.prepare(`
      INSERT INTO inpx_inp_cache (source_id, inp_filename, content_hash, book_count, last_imported_at)
      VALUES (?, ?, ?, ?, datetime('now'))
      ON CONFLICT(source_id, inp_filename) DO UPDATE SET
        content_hash = excluded.content_hash,
        book_count = excluded.book_count,
        last_imported_at = excluded.last_imported_at
    `);

    // Merged: fetch content_hash + book_count in one query (was 2 separate)
    const getCacheInfo = db.prepare(
      `SELECT content_hash, book_count FROM inpx_inp_cache WHERE source_id = ? AND inp_filename = ?`
    );

    const getExistingLibIds = db.prepare(
      `SELECT lib_id as inpx_lib_id FROM book_source_inpx WHERE source_id = ? AND folder = ?`
    );

    // Enum helpers (prepared)
    const insertAuthorEnum = db.prepare(`INSERT OR IGNORE INTO enum_authors (name) VALUES (?)`);
    const getAuthorId = db.prepare(`SELECT id FROM enum_authors WHERE name = ?`);
    const insertGenreEnum = db.prepare(`INSERT OR IGNORE INTO enum_genres (name, group_name) VALUES (?, ?)`);
    const getGenreId = db.prepare(`SELECT id FROM enum_genres WHERE name = ?`);
    const insertSeriesEnum = db.prepare(`INSERT OR IGNORE INTO enum_series (name) VALUES (?)`);
    const getSeriesIdStmt = db.prepare(`SELECT id FROM enum_series WHERE name = ?`);
    const insertTagEnum = db.prepare(`INSERT OR IGNORE INTO enum_tags (name) VALUES (?)`);
    const getTagIdStmt = db.prepare(`SELECT id FROM enum_tags WHERE name = ?`);
    const insertLanguageEnum = db.prepare(`INSERT OR IGNORE INTO enum_languages (code) VALUES (?)`);
    const getLanguageIdStmt = db.prepare(`SELECT id FROM enum_languages WHERE code = ?`);
    const insertInpxFolderEnum = db.prepare(`INSERT OR IGNORE INTO enum_inpx_folders (name) VALUES (?)`);
    const getInpxFolderIdStmt = db.prepare(`SELECT id FROM enum_inpx_folders WHERE name = ?`);

    const insertBookAuthor = db.prepare(
      `INSERT OR IGNORE INTO book_authors (book_id, author_id, position) VALUES (?, ?, ?)`
    );
    const insertBookGenre = db.prepare(
      `INSERT OR IGNORE INTO book_genres (book_id, genre_id) VALUES (?, ?)`
    );
    const insertBookTag = db.prepare(
      `INSERT OR IGNORE INTO book_tags (book_id, tag_id) VALUES (?, ?)`
    );

    // Prepared junction deletes (was ad-hoc db.prepare inside updateBookRow)
    const deleteBookAuthors = db.prepare(`DELETE FROM book_authors WHERE book_id = ?`);
    const deleteBookGenres = db.prepare(`DELETE FROM book_genres WHERE book_id = ?`);
    const deleteBookTags = db.prepare(`DELETE FROM book_tags WHERE book_id = ?`);

    const getBookIdByInpx = db.prepare(
      `SELECT book_id as id FROM book_source_inpx WHERE source_id = ? AND lib_id = ? LIMIT 1`
    );

    // ─── Pre-load enum caches (warm start → 0 DB calls for known values) ─
    const authorIdCache = new Map<string, number>();
    const genreIdCache = new Map<string, number>();
    const seriesIdCache = new Map<string, number>();
    const tagIdCache = new Map<string, number>();
    const languageIdCache = new Map<string, number>();
    const inpxFolderIdCache = new Map<string, number>();

    for (const r of db.prepare('SELECT id, name FROM enum_authors').all() as any[])
      authorIdCache.set(r.name, r.id);
    for (const r of db.prepare('SELECT id, name FROM enum_genres').all() as any[])
      genreIdCache.set(r.name, r.id);
    for (const r of db.prepare('SELECT id, name FROM enum_series').all() as any[])
      seriesIdCache.set(r.name, r.id);
    for (const r of db.prepare('SELECT id, name FROM enum_tags').all() as any[])
      tagIdCache.set(r.name, r.id);
    for (const r of db.prepare('SELECT id, code FROM enum_languages').all() as any[])
      languageIdCache.set(r.code, r.id);
    for (const r of db.prepare('SELECT id, name FROM enum_inpx_folders').all() as any[])
      inpxFolderIdCache.set(r.name, r.id);

    // ─── Enum resolvers (cache hit = 0 DB calls, miss = 1-2 calls) ───────

    function resolveAuthorId(name: string): number {
      let id = authorIdCache.get(name);
      if (id !== undefined) return id;
      const res = insertAuthorEnum.run(name);
      id = res.changes > 0
        ? res.lastInsertRowid as number
        : (getAuthorId.get(name) as { id: number }).id;
      authorIdCache.set(name, id);
      return id;
    }

    function resolveGenreId(name: string): number {
      let id = genreIdCache.get(name);
      if (id !== undefined) return id;
      const res = insertGenreEnum.run(name, null);
      id = res.changes > 0
        ? res.lastInsertRowid as number
        : (getGenreId.get(name) as { id: number }).id;
      genreIdCache.set(name, id);
      return id;
    }

    function resolveSeriesId(name: string): number {
      let id = seriesIdCache.get(name);
      if (id !== undefined) return id;
      const res = insertSeriesEnum.run(name);
      id = res.changes > 0
        ? res.lastInsertRowid as number
        : (getSeriesIdStmt.get(name) as { id: number }).id;
      seriesIdCache.set(name, id);
      return id;
    }

    function resolveTagId(name: string): number {
      let id = tagIdCache.get(name);
      if (id !== undefined) return id;
      const res = insertTagEnum.run(name);
      id = res.changes > 0
        ? res.lastInsertRowid as number
        : (getTagIdStmt.get(name) as { id: number }).id;
      tagIdCache.set(name, id);
      return id;
    }

    function resolveLanguageId(code: string): number {
      let id = languageIdCache.get(code);
      if (id !== undefined) return id;
      const res = insertLanguageEnum.run(code);
      id = res.changes > 0
        ? res.lastInsertRowid as number
        : (getLanguageIdStmt.get(code) as { id: number }).id;
      languageIdCache.set(code, id);
      return id;
    }

    function resolveInpxFolderId(name: string): number {
      let id = inpxFolderIdCache.get(name);
      if (id !== undefined) return id;
      const res = insertInpxFolderEnum.run(name);
      id = res.changes > 0
        ? res.lastInsertRowid as number
        : (getInpxFolderIdStmt.get(name) as { id: number }).id;
      inpxFolderIdCache.set(name, id);
      return id;
    }

    // ─── Row helpers (FTS deferred to bulk rebuild at end) ────────────────

    function insertBookRow(book: BookRow): number | null {
      const languageId = book.language ? resolveLanguageId(book.language) : null;

      const res = insertBook.run(
        book.title, book.author,
        naturalSortKey(book.title), naturalSortKey(book.author),
        book.year, book.dateAdded,
        languageId, book.libraryId
      );

      const bookId = res.lastInsertRowid as number;

      // Library membership
      insertMembership.run(bookId, book.libraryId);

      // Series via junction
      if (book.series) {
        insertBookSeries.run(bookId, resolveSeriesId(book.series), book.seriesIndex ?? null);
      }

      // File record
      insertBookFile.run(
        bookId, book.inpxSourceId, book.format.toLowerCase(),
        book.filePath, book.fileSize
      );

      // Source link
      insertBookSourceInpx.run(
        bookId, book.inpxSourceId, book.inpxLibId,
        book.inpxFolder, book.inpxFilename,
        book.inpxInsideNo, book.inpxRate
      );

      // Junction rows
      for (let i = 0; i < book.authorNames.length; i++) {
        if (book.authorNames[i]) insertBookAuthor.run(bookId, resolveAuthorId(book.authorNames[i]), i);
      }
      for (const g of book.genreNames) {
        if (g) insertBookGenre.run(bookId, resolveGenreId(g));
      }
      for (const k of book.tagNames) {
        if (k) insertBookTag.run(bookId, resolveTagId(k));
      }

      return bookId;
    }

    function updateBookRow(book: BookRow, record: InpxRecord) {
      const languageId = book.language ? resolveLanguageId(book.language) : null;

      updateBookStmt.run(
        book.title, book.author,
        book.year,
        languageId,
        sourceId, record.libId
      );

      // Update junction rows: get book ID, clear and re-insert
      const row = getBookIdByInpx.get(sourceId, record.libId) as { id: number } | undefined;
      if (row) {
        const bookId = row.id;
        deleteBookAuthors.run(bookId);
        deleteBookGenres.run(bookId);
        deleteBookTags.run(bookId);
        db.prepare(`DELETE FROM book_series WHERE book_id = ?`).run(bookId);

        for (let i = 0; i < book.authorNames.length; i++) {
          if (book.authorNames[i]) insertBookAuthor.run(bookId, resolveAuthorId(book.authorNames[i]), i);
        }
        for (const g of book.genreNames) {
          if (g) insertBookGenre.run(bookId, resolveGenreId(g));
        }
        for (const k of book.tagNames) {
          if (k) insertBookTag.run(bookId, resolveTagId(k));
        }
        if (book.series) {
          insertBookSeries.run(bookId, resolveSeriesId(book.series), book.seriesIndex ?? null);
        }
      }
    }

    // ─── Main import loop (single ZIP pass — meta extracted inline) ──────

    for await (const entry of extractInpxEntries(buffer, meta)) {
      seenInpFiles.add(entry.filename);

      const cached = getCacheInfo.get(sourceId, entry.filename) as
        { content_hash: string; book_count: number } | undefined;
      if (cached && cached.content_hash === entry.contentHash && !force) {
        totalImported += cached.book_count || 0;
        continue;
      }

      const lines = entry.content.split('\n');
      const records: InpxRecord[] = [];
      for (const line of lines) {
        const record = parseInpxLine(line, entry.filename);
        if (record) records.push(record);
      }

      const isIncremental = !!cached;

      if (isIncremental) {
        const folderId = resolveInpxFolderId(entry.filename);
        const existingRows = getExistingLibIds.all(sourceId, folderId) as { inpx_lib_id: string }[];
        const existingIds = new Set(existingRows.map((r) => r.inpx_lib_id));
        const newIds = new Set(records.map((r) => r.libId));

        const batchInserts: InpxRecord[] = [];
        const batchUpdates: InpxRecord[] = [];
        const batchDeletes: string[] = [];

        for (const record of records) {
          if (record.isDeleted) {
            batchDeletes.push(record.libId);
          } else if (existingIds.has(record.libId)) {
            batchUpdates.push(record);
          } else {
            batchInserts.push(record);
          }
        }

        for (const id of existingIds) {
          if (!newIds.has(id)) {
            batchDeletes.push(id);
          }
        }

        db.transaction(() => {
          for (const record of batchInserts) {
            const book = recordToBook(record, sourceId, libraryId);
            insertBookRow(book);
          }
          for (const record of batchUpdates) {
            const book = recordToBook(record, sourceId, libraryId);
            updateBookRow(book, record);
          }
          for (const libId of batchDeletes) {
            softDeleteBook.run(sourceId, libId);
          }
        })();

        totalImported += records.filter((r) => !r.isDeleted).length;
      } else {
        for (let i = 0; i < records.length; i += BATCH_SIZE) {
          const batch = records.slice(i, i + BATCH_SIZE);
          db.transaction(() => {
            for (const record of batch) {
              if (record.isDeleted) continue;
              const book = recordToBook(record, sourceId, libraryId);
              insertBookRow(book);
            }
          })();

          totalImported += batch.filter((r) => !r.isDeleted).length;
        }
      }

      upsertCache.run(
        sourceId, entry.filename, entry.contentHash,
        records.filter((r) => !r.isDeleted).length
      );

      processed++;
      if (processed % 10 === 0) {
        db.prepare(`
          UPDATE scan_jobs SET processed_files = ?, added = ? WHERE id = ?
        `).run(processed, totalImported, jobId);
      }
    }

    // Handle removed .inp files
    const cachedInps = db.prepare(
      `SELECT inp_filename FROM inpx_inp_cache WHERE source_id = ?`
    ).all(sourceId) as { inp_filename: string }[];

    for (const cached of cachedInps) {
      if (!seenInpFiles.has(cached.inp_filename)) {
        // Soft-delete all books from the removed folder via book_source_inpx.folder
        db.prepare(`
          UPDATE books SET deleted_at = unixepoch()
          WHERE id IN (
            SELECT book_id FROM book_source_inpx WHERE source_id = ? AND folder = ?
          ) AND deleted_at IS NULL
        `).run(sourceId, cached.inp_filename);

        db.prepare(`DELETE FROM inpx_inp_cache WHERE source_id = ? AND inp_filename = ?`)
          .run(sourceId, cached.inp_filename);
      }
    }

    // ─── Bulk FTS rebuild (was per-row insert — now single bulk operation)
    console.log('[INPX] Rebuilding FTS index...');
    db.exec(`INSERT INTO books_fts(books_fts) VALUES('delete-all')`);
    db.exec(`
      INSERT INTO books_fts (rowid, title, author_text, series_text)
      SELECT b.id, NORMALIZE_YO(b.title), NORMALIZE_YO(COALESCE(b.author, '')),
        NORMALIZE_YO(COALESCE((
          SELECT es.name FROM book_series bs
          JOIN enum_series es ON es.id = bs.series_id
          WHERE bs.book_id = b.id AND bs.position = 1 LIMIT 1
        ), ''))
      FROM books b WHERE b.deleted_at IS NULL
    `);

    // Update query planner statistics after bulk changes
    db.exec('ANALYZE');
    invalidateFiltersCache();

    // Update source record
    db.prepare(`
      UPDATE inpx_sources SET
        file_hash = ?, total_books = ?,
        collection_info = ?, version_info = ?,
        last_imported_at = datetime('now')
      WHERE id = ?
    `).run(fileHash, totalImported, meta.collectionInfo, meta.versionInfo, sourceId);

    // Finalize job
    db.prepare(`
      UPDATE scan_jobs SET
        processed_files = ?, added = ?, total_files = ?,
        status = 'completed', completed_at = datetime('now')
      WHERE id = ?
    `).run(processed, totalImported, processed, jobId);

    } finally {
      db.pragma('foreign_keys = ON');
    }
  },

  async rescanAll(jobId: number, libraryId: number): Promise<void> {
    const db = getDb();
    const sources = this.getSourcesByLibrary(libraryId);

    if (sources.length === 0) {
      db.prepare(`
        UPDATE scan_jobs SET status = 'completed', completed_at = datetime('now') WHERE id = ?
      `).run(jobId);
      return;
    }

    db.prepare(`UPDATE scan_jobs SET total_files = ? WHERE id = ?`).run(sources.length, jobId);

    let processedSources = 0;

    for (const source of sources) {
      try {
        if (!existsSync(source.inpxFile)) {
          console.warn(`[INPX] Source ${source.id}: file not found at ${source.inpxFile}, skipping`);
          processedSources++;
          continue;
        }

        await this.runImport(jobId, source.id, libraryId);
      } catch (err: any) {
        console.error(`[INPX] Source ${source.id} import error:`, err);
      }

      processedSources++;
      db.prepare(`UPDATE scan_jobs SET processed_files = ? WHERE id = ?`)
        .run(processedSources, jobId);
    }

    db.prepare(`
      UPDATE scan_jobs SET status = 'completed', completed_at = datetime('now') WHERE id = ?
    `).run(jobId);
  },

  async removeSource(sourceId: number): Promise<{ removed: number }> {
    return this.deleteSource(sourceId);
  },
};
