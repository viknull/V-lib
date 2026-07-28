import { existsSync } from 'fs';
import { join } from 'path';

interface CatalogDbCleanupParams {
  db: any;
  sourceId: number;
  booksPath: string;
  setStage: (msg: string) => void;
  logStage: (msg: string) => void;
}

export interface CatalogDbCleanupResult {
  /** Entire cards removed because no usable source file remained. */
  removedBooks: number;
  /** Detached virtual catalog file records while another file kept the card alive. */
  removedFiles: number;
  noFileBooksDeleted: number;
  missingFileBooksDeleted: number;
  orphanBooksDeleted: number;
}

const CLEANUP_BATCH_SIZE = 500;

const BOOK_RELATION_TABLES = [
  'book_authors', 'book_genres', 'book_tags', 'book_series',
  'books_to_categories', 'book_sections', 'reading_progress',
  'bookmarks', 'annotations', 'user_reading_list', 'book_materials',
  'book_files', 'book_source_inpx', 'book_source_flib',
  'book_source_libgen', 'book_source_catalog', 'book_source_filesystem',
  'book_file_identities',
  'book_periodical_issues',
  'book_library_memberships',
] as const;

function normalizeIds(ids: number[]): number[] {
  return [...new Set(ids.filter((id) => Number.isSafeInteger(id) && id > 0))];
}

function sqlLikePrefix(value: string): string {
  return `${value.replace(/[\\%_]/g, '\\$&')}%`;
}

/**
 * Import jobs intentionally disable foreign keys for throughput. Delete every
 * dependent row explicitly so cleanup cannot leave stale relations behind.
 * Callers pass at most CLEANUP_BATCH_SIZE IDs, keeping bound parameters and
 * JS memory bounded even when a source has millions of stale records.
 */
function deleteBooksByIds(db: any, inputIds: number[]): number {
  const bookIds = normalizeIds(inputIds);
  if (bookIds.length === 0) return 0;

  const placeholders = bookIds.map(() => '?').join(', ');
  const targetBooks = `SELECT id FROM books WHERE id IN (${placeholders})`;
  const deleted = (db.prepare(`SELECT COUNT(*) AS count FROM books WHERE id IN (${placeholders})`)
    .get(...bookIds) as { count: number }).count;
  if (deleted === 0) return 0;

  db.transaction(() => {
    try {
      db.prepare(`DELETE FROM books_fts WHERE rowid IN (${targetBooks})`).run(...bookIds);
    } catch {
      // A damaged or pre-FTS database must not block relation cleanup.
    }
    for (const table of BOOK_RELATION_TABLES) {
      db.prepare(`DELETE FROM ${table} WHERE book_id IN (${targetBooks})`).run(...bookIds);
    }
    db.prepare(`DELETE FROM books WHERE id IN (${placeholders})`).run(...bookIds);
  })();

  return deleted;
}

function deleteFileRowsById(db: any, inputIds: number[]): number {
  const fileIds = normalizeIds(inputIds);
  if (fileIds.length === 0) return 0;
  const placeholders = fileIds.map(() => '?').join(', ');
  db.prepare(`
    DELETE FROM book_file_identities
    WHERE (source_id, file_path) IN (
      SELECT source_id, file_path FROM book_files WHERE id IN (${placeholders})
    )
  `).run(...fileIds);
  return db.prepare(`DELETE FROM book_files WHERE id IN (${placeholders})`).run(...fileIds).changes;
}

function deleteNoFileBooks(db: any, emptyPath: string, sourceId: number): number {
  const findPage = db.prepare(`
    SELECT bf.book_id
    FROM book_files bf
    WHERE bf.file_path = ?
      AND bf.source_id = ?
      AND bf.book_id > ?
      AND NOT EXISTS (
        SELECT 1
        FROM book_files bf2
        WHERE bf2.book_id = bf.book_id AND bf2.file_path != ?
      )
    ORDER BY bf.book_id
    LIMIT ?
  `);

  let deleted = 0;
  let lastBookId = 0;
  while (true) {
    const rows = findPage.all(emptyPath, sourceId, lastBookId, emptyPath, CLEANUP_BATCH_SIZE) as {
      book_id: number;
    }[];
    if (rows.length === 0) break;

    const ids = rows.map((row) => row.book_id);
    deleted += deleteBooksByIds(db, ids);
    lastBookId = rows[rows.length - 1].book_id;
  }
  return deleted;
}

function cleanupMissingFiles(db: any, sourceId: number, booksPath: string, prefix: string, emptyPath: string): {
  booksDeleted: number;
  filesDeleted: number;
} {
  const prefixPattern = sqlLikePrefix(prefix);
  const findPage = db.prepare(`
    SELECT bf.id, bf.book_id, bf.file_path,
      EXISTS (
        SELECT 1
        FROM book_files bf2
        WHERE bf2.book_id = bf.book_id AND bf2.file_path NOT LIKE ? ESCAPE '\\'
      ) AS has_other_files
    FROM book_files bf
    JOIN books b ON b.id = bf.book_id
    WHERE bf.source_id = ?
      AND bf.file_path != ?
      AND bf.file_path LIKE ? ESCAPE '\\'
      AND bf.id > ?
    ORDER BY bf.id
    LIMIT ?
  `);

  let booksDeleted = 0;
  let filesDeleted = 0;
  let lastFileId = 0;

  while (true) {
    const rows = findPage.all(prefixPattern, sourceId, emptyPath, prefixPattern, lastFileId, CLEANUP_BATCH_SIZE) as {
      id: number;
      book_id: number;
      file_path: string;
      has_other_files: number;
    }[];
    if (rows.length === 0) break;

    const booksToDelete: number[] = [];
    const filesToDelete: number[] = [];
    for (const row of rows) {
      const relativePath = row.file_path.slice(prefix.length);
      if (existsSync(join(booksPath, relativePath))) continue;
      if (row.has_other_files) filesToDelete.push(row.id);
      else booksToDelete.push(row.book_id);
    }

    // The cursor must advance before any row from this page is removed.
    lastFileId = rows[rows.length - 1].id;
    booksDeleted += deleteBooksByIds(db, booksToDelete);
    filesDeleted += deleteFileRowsById(db, filesToDelete);
  }

  return { booksDeleted, filesDeleted };
}

function deleteOrphanBooks(db: any, sourceId: number): number {
  const findPage = db.prepare(`
    SELECT b.id
    FROM books b
    WHERE b.primary_source_id = ?
      AND b.id > ?
      AND NOT EXISTS (SELECT 1 FROM book_files bf WHERE bf.book_id = b.id)
    ORDER BY b.id
    LIMIT ?
  `);

  let deleted = 0;
  let lastBookId = 0;
  while (true) {
    const rows = findPage.all(sourceId, lastBookId, CLEANUP_BATCH_SIZE) as { id: number }[];
    if (rows.length === 0) break;

    const ids = rows.map((row) => row.id);
    deleted += deleteBooksByIds(db, ids);
    lastBookId = rows[rows.length - 1].id;
  }
  return deleted;
}

export function cleanupCatalogDbImport(params: CatalogDbCleanupParams): CatalogDbCleanupResult {
  const { db, sourceId, booksPath, setStage, logStage } = params;
  const emptyPath = `catalog_db://${sourceId}/`;
  const prefix = `catalog_db://${sourceId}/`;

  setStage('Удаление записей без файла...');
  logStage('removing no-file catalog entries...');
  const noFileBooksDeleted = deleteNoFileBooks(db, emptyPath, sourceId);
  db.prepare(
    `DELETE FROM book_file_identities WHERE file_path = ? AND source_id = ?`,
  ).run(emptyPath, sourceId);
  const emptyBookFileRowsDeleted = db.prepare(
    `DELETE FROM book_files WHERE file_path = ? AND source_id = ?`,
  ).run(emptyPath, sourceId).changes;
  logStage(`no-file cleanup: ${noFileBooksDeleted} books deleted, ${emptyBookFileRowsDeleted} empty file entries removed`);

  const missing = cleanupMissingFiles(db, sourceId, booksPath, prefix, emptyPath);
  logStage(`missing-file cleanup: ${missing.booksDeleted} books deleted, ${missing.filesDeleted} file entries removed`);

  const orphanBooksDeleted = deleteOrphanBooks(db, sourceId);
  if (orphanBooksDeleted > 0) {
    logStage(`orphan-book cleanup: ${orphanBooksDeleted} books with no file entries deleted`);
  }

  const removedBooks = noFileBooksDeleted + missing.booksDeleted + orphanBooksDeleted;
  const removedFiles = emptyBookFileRowsDeleted + missing.filesDeleted;
  logStage(`cleanup summary: -${removedBooks} cards, -${removedFiles} detached file records`);
  return {
    removedBooks,
    removedFiles,
    noFileBooksDeleted,
    missingFileBooksDeleted: missing.booksDeleted,
    orphanBooksDeleted,
  };
}
