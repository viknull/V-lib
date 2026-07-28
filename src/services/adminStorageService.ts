import { existsSync, readdirSync } from 'fs';
import { mkdir, rename, rmdir, stat } from 'fs/promises';
import { join } from 'path';
import { getDb } from '@/libs/database';
import { getDataDir, hashFile, resolveLibraryPath, resolveUniqueFilename, sanitizeFilename } from '@/utils/fileUtils';
import { scanJobService } from '@/services/scanJobService';
import { assignBookLibrary } from '@/services/books/bookLibraryAssignment';
import { invalidateFiltersCache } from '@/services/bookService';

export class AdminStorageError extends Error {
  constructor(message: string, readonly status = 500) {
    super(message);
    this.name = 'AdminStorageError';
  }
}

export interface LegacyStorageInfo {
  needed: boolean;
  fileCount: number;
}

export interface StorageMigrationResult {
  migrated: number;
  skipped: number;
  errors: number;
  errorLog: string[];
  oldStorageRemoved: boolean;
}

const LEGACY_STORAGE_BATCH_SIZE = 100;

function sqlLikePrefix(value: string): string {
  return `${value.replace(/[\\%_]/g, '\\$&')}%`;
}

function countBooksInOldStorage(oldBooksDir: string): number {
  const db = getDb();
  return (db.prepare(`
    SELECT COUNT(*) as c
    FROM books b
    JOIN book_files bf ON bf.book_id = b.id
    WHERE bf.file_path LIKE ? ESCAPE '\\' AND b.deleted_at IS NULL
  `).get(sqlLikePrefix(oldBooksDir)) as { c: number }).c;
}

export const adminStorageService = {
  getStorageStats() {
    const db = getDb();
    const libraries = db.prepare(
      `SELECT id, name, slug FROM libraries ORDER BY sort_order ASC`
    ).all() as { id: number; name: string; slug: string }[];
    const roots = libraries.map((library) => {
      const rootPath = `libraries/${library.slug}`;
      return { ...library, rootPath, rootAbsPath: resolveLibraryPath(rootPath) };
    });
    const expectedRootsValues = roots.map(() => '(?, ?)').join(', ');
    const expectedRootsParams = roots.flatMap((root) => [root.id, sqlLikePrefix(root.rootAbsPath)]);
    const aggregates = roots.length === 0 ? [] : db.prepare(`
      WITH expected_roots(library_id, path_prefix) AS (
        VALUES ${expectedRootsValues}
      ),
      book_counts AS (
        SELECT library_id, COUNT(*) AS book_count
        FROM books
        WHERE deleted_at IS NULL
        GROUP BY library_id
      ),
      file_sizes AS (
        SELECT b.library_id, COALESCE(SUM(bf.file_size), 0) AS total_size
        FROM books b
        JOIN book_files bf ON bf.book_id = b.id
        WHERE b.deleted_at IS NULL
        GROUP BY b.library_id
      ),
      lost_files AS (
        SELECT b.library_id, COUNT(*) AS lost_count
        FROM books b
        JOIN book_files bf ON bf.book_id = b.id AND bf.is_primary = 1
        JOIN expected_roots er ON er.library_id = b.library_id
        WHERE b.deleted_at IS NULL
          AND bf.file_path NOT LIKE er.path_prefix ESCAPE '\\'
        GROUP BY b.library_id
      )
      SELECT
        l.id AS library_id,
        COALESCE(bc.book_count, 0) AS book_count,
        COALESCE(fs.total_size, 0) AS total_size,
        COALESCE(lf.lost_count, 0) AS lost_count
      FROM libraries l
      LEFT JOIN book_counts bc ON bc.library_id = l.id
      LEFT JOIN file_sizes fs ON fs.library_id = l.id
      LEFT JOIN lost_files lf ON lf.library_id = l.id
    `).all(...expectedRootsParams) as Array<{
      library_id: number;
      book_count: number;
      total_size: number;
      lost_count: number;
    }>;
    const aggregatesByLibrary = new Map(aggregates.map((row) => [row.library_id, row]));
    const latestJobs = scanJobService.getLatestByLibraries(libraries.map((library) => library.id));

    const stats = roots.map((lib) => {
      const aggregate = aggregatesByLibrary.get(lib.id);
      const lastJob = latestJobs.get(lib.id);
      return {
        libraryId: lib.id,
        librarySlug: lib.slug,
        libraryName: lib.name,
        rootPath: lib.rootPath,
        rootExists: existsSync(lib.rootAbsPath),
        bookCount: aggregate?.book_count ?? 0,
        totalSize: aggregate?.total_size ?? 0,
        lostCount: aggregate?.lost_count ?? 0,
        lastScan: lastJob
          ? {
              status: lastJob.status,
              added: lastJob.added,
              updated: lastJob.updated,
              moved: lastJob.moved,
              removed: lastJob.removed,
              errors: lastJob.errors,
              startedAt: lastJob.startedAt,
              completedAt: lastJob.completedAt,
            }
          : null,
      };
    });

    const oldBooksDir = join(/*turbopackIgnore: true*/ getDataDir(), 'books');
    const migrationNeeded = existsSync(oldBooksDir) && countBooksInOldStorage(oldBooksDir) > 0;

    return { stats, migrationNeeded };
  },

  getLegacyStorageInfo(): LegacyStorageInfo {
    const oldBooksDir = join(/*turbopackIgnore: true*/ getDataDir(), 'books');
    if (!existsSync(oldBooksDir)) {
      return { needed: false, fileCount: 0 };
    }

    const fileCount = countBooksInOldStorage(oldBooksDir);
    return { needed: fileCount > 0, fileCount };
  },

  async migrateLegacyStorage(): Promise<StorageMigrationResult | { message: string }> {
    const oldBooksDir = join(/*turbopackIgnore: true*/ getDataDir(), 'books');
    if (!existsSync(oldBooksDir)) {
      return { message: 'No old storage found, nothing to migrate.' };
    }

    const db = getDb();
    const defaultLibrary = db.prepare(
      `SELECT id, slug FROM libraries ORDER BY sort_order ASC, id ASC LIMIT 1`
    ).get() as { id: number; slug: string } | undefined;

    if (!defaultLibrary) {
      throw new AdminStorageError('No libraries found', 500);
    }

    const rootPath = `libraries/${defaultLibrary.slug}`;
    const unsortedDir = join(/*turbopackIgnore: true*/ getDataDir(), rootPath, '_unsorted');
    await mkdir(unsortedDir, { recursive: true });

    const findLegacyFilesPage = db.prepare(`
      SELECT bf.id AS file_id, b.id, b.title, b.author, bf.file_path,
             b.library_id
      FROM books b
      JOIN book_files bf ON bf.book_id = b.id AND bf.is_primary = 1
      WHERE bf.file_path LIKE ? ESCAPE '\\'
        AND b.deleted_at IS NULL
        AND bf.id > ?
      ORDER BY bf.id
      LIMIT ?
    `);
    const legacyPathPattern = sqlLikePrefix(oldBooksDir);

    let migrated = 0;
    let skipped = 0;
    let errors = 0;
    const errorLog: string[] = [];
    const affectedLibraryIds = new Set<number>([defaultLibrary.id]);
    let lastFileId = 0;

    while (true) {
      const booksInOldPath = findLegacyFilesPage.all(
        legacyPathPattern,
        lastFileId,
        LEGACY_STORAGE_BATCH_SIZE,
      ) as {
        file_id: number;
        id: number;
        title: string;
        author: string | null;
        file_path: string;
        library_id: number;
      }[];
      if (booksInOldPath.length === 0) break;

      // Advance the keyset cursor before a successful move changes file_path.
      lastFileId = booksInOldPath[booksInOldPath.length - 1].file_id;
      for (const book of booksInOldPath) {
        try {
          if (!existsSync(book.file_path)) {
            skipped++;
            continue;
          }

          const ext = book.file_path.split('.').pop()?.toLowerCase() || '';
          const titlePart = book.title || book.file_path.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || String(book.id);
          const rawName = book.author
            ? `${titlePart} - ${book.author}.${ext}`
            : `${titlePart}.${ext}`;

          const safeName = sanitizeFilename(rawName.replace(/\.[^.]+$/, '')) + `.${ext}`;
          const uniqueName = await resolveUniqueFilename(unsortedDir, safeName);
          const newPath = join(unsortedDir, uniqueName);
          const newHash = await hashFile(book.file_path);
          const fileStat = await stat(book.file_path);
          const fileMtime = Math.floor(fileStat.mtimeMs / 1000);

          await rename(book.file_path, newPath);

          db.transaction(() => {
            db.prepare(`
              UPDATE book_files SET file_path = ?, md5 = ?, file_mtime = ?
              WHERE id = ?
            `).run(newPath, newHash, fileMtime, book.file_id);
            assignBookLibrary(db, book.id, defaultLibrary.id);
          })();

          if (book.library_id > 0) affectedLibraryIds.add(book.library_id);
          migrated++;
        } catch (err) {
          errors++;
          if (errorLog.length < 50) {
            errorLog.push(`Book ${book.id}: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }
    }

    try {
      const userDirs = readdirSync(oldBooksDir);
      for (const userDir of userDirs) {
        try {
          await rmdir(join(oldBooksDir, userDir));
        } catch {}
      }
      await rmdir(oldBooksDir);
    } catch {}

    if (migrated > 0) {
      invalidateFiltersCache({ libraryIds: affectedLibraryIds });
    }

    return {
      migrated,
      skipped,
      errors,
      errorLog,
      oldStorageRemoved: !existsSync(oldBooksDir),
    };
  },

  clearLibraryBooks(libraryId: number): { deleted: number; libraryName: string } {
    const db = getDb();
    const library = db.prepare(`SELECT id, name FROM libraries WHERE id = ?`).get(libraryId) as
      | { id: number; name: string }
      | undefined;

    if (!library) {
      throw new AdminStorageError('Library not found', 404);
    }

    const { deleted } = db.transaction(() => {
      const deleted = (db.prepare(`
        SELECT COUNT(*) AS count FROM books WHERE library_id = ?
      `).get(libraryId) as { count: number }).count;
      const targetBookIds = `SELECT id FROM books WHERE library_id = ?`;

      if (deleted > 0) {
        // Keep IDs inside SQLite. A 1M-book library cannot be represented by a
        // JavaScript array or a single IN (?, …) expression within SQLite's
        // bound-parameter limit.
        const relatedTables = [
          'book_authors', 'book_genres', 'book_tags', 'book_series',
          'books_to_categories', 'book_sections', 'reading_progress',
          'bookmarks', 'annotations', 'user_reading_list', 'book_materials',
          'book_files', 'book_source_inpx', 'book_source_inpx_records', 'book_source_flib',
          'book_source_libgen', 'book_source_catalog', 'book_source_filesystem',
          'book_file_identities',
          'book_periodical_issues',
          'book_library_memberships',
        ];
        for (const table of relatedTables) {
          db.prepare(`DELETE FROM ${table} WHERE book_id IN (${targetBookIds})`).run(libraryId);
        }
        db.prepare(`DELETE FROM books_fts WHERE rowid IN (${targetBookIds})`).run(libraryId);
        db.prepare(`DELETE FROM books WHERE library_id = ?`).run(libraryId);
      }

      db.prepare(`DELETE FROM book_library_memberships WHERE library_id = ?`).run(libraryId);
      return { deleted };
    })();

    invalidateFiltersCache({ libraryIds: [libraryId] });

    return { deleted, libraryName: library.name };
  },
};
