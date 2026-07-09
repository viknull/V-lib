import { existsSync, readdirSync } from 'fs';
import { mkdir, rename, rmdir, stat } from 'fs/promises';
import { join } from 'path';
import { getDb } from '@/libs/database';
import { getDataDir, hashFile, resolveLibraryPath, resolveUniqueFilename, sanitizeFilename } from '@/utils/fileUtils';
import { scanJobService } from '@/services/scanJobService';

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

function countBooksInOldStorage(oldBooksDir: string): number {
  const db = getDb();
  return (db.prepare(`
    SELECT COUNT(*) as c
    FROM books b
    JOIN book_files bf ON bf.book_id = b.id
    WHERE bf.file_path LIKE ? AND b.deleted_at IS NULL
  `).get(`${oldBooksDir}%`) as { c: number }).c;
}

export const adminStorageService = {
  getStorageStats() {
    const db = getDb();
    const libraries = db.prepare(
      `SELECT id, name, slug FROM libraries ORDER BY sort_order ASC`
    ).all() as { id: number; name: string; slug: string }[];

    const stats = libraries.map((lib) => {
      const rootPath = `libraries/${lib.slug}`;
      const rootAbsPath = resolveLibraryPath(rootPath);

      const bookCount = (db.prepare(`
        SELECT COUNT(*) as c FROM books b
        JOIN book_library_memberships blm ON blm.book_id = b.id AND blm.library_id = ?
        WHERE b.deleted_at IS NULL
      `).get(lib.id) as { c: number }).c;

      const totalSizeRow = db.prepare(`
        SELECT SUM(bf.file_size) as s
        FROM book_files bf
        JOIN book_library_memberships blm ON blm.book_id = bf.book_id AND blm.library_id = ?
        JOIN books b ON b.id = bf.book_id
        WHERE b.deleted_at IS NULL
      `).get(lib.id) as { s: number | null };

      const lostCount = (db.prepare(`
        SELECT COUNT(*) as c
        FROM books b
        JOIN book_library_memberships blm ON blm.book_id = b.id AND blm.library_id = ?
        JOIN book_files bf ON bf.book_id = b.id AND bf.is_primary = 1
        WHERE b.deleted_at IS NULL
          AND bf.file_path NOT LIKE ?
      `).get(lib.id, `${rootAbsPath}%`) as { c: number }).c;

      const lastJob = scanJobService.getLatest(lib.id);
      return {
        libraryId: lib.id,
        librarySlug: lib.slug,
        libraryName: lib.name,
        rootPath,
        rootExists: existsSync(rootAbsPath),
        bookCount,
        totalSize: totalSizeRow.s ?? 0,
        lostCount,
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

    const oldBooksDir = join(getDataDir(), 'books');
    const migrationNeeded = existsSync(oldBooksDir) && countBooksInOldStorage(oldBooksDir) > 0;

    return { stats, migrationNeeded };
  },

  getLegacyStorageInfo(): LegacyStorageInfo {
    const oldBooksDir = join(getDataDir(), 'books');
    if (!existsSync(oldBooksDir)) {
      return { needed: false, fileCount: 0 };
    }

    const fileCount = countBooksInOldStorage(oldBooksDir);
    return { needed: fileCount > 0, fileCount };
  },

  async migrateLegacyStorage(): Promise<StorageMigrationResult | { message: string }> {
    const oldBooksDir = join(getDataDir(), 'books');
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
    const unsortedDir = join(getDataDir(), rootPath, '_unsorted');
    await mkdir(unsortedDir, { recursive: true });

    const booksInOldPath = db.prepare(`
      SELECT b.id, b.title, b.author, bf.file_path,
             (SELECT library_id FROM book_library_memberships WHERE book_id = b.id LIMIT 1) as library_id
      FROM books b
      JOIN book_files bf ON bf.book_id = b.id AND bf.is_primary = 1
      WHERE bf.file_path LIKE ? AND b.deleted_at IS NULL
    `).all(`${oldBooksDir}%`) as {
      id: number; title: string; author: string | null;
      file_path: string; library_id: number;
    }[];

    let migrated = 0;
    let skipped = 0;
    let errors = 0;
    const errorLog: string[] = [];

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

        db.prepare(`
          UPDATE book_files SET file_path = ?, md5 = ?, file_mtime = ?
          WHERE book_id = ? AND is_primary = 1
        `).run(newPath, newHash, fileMtime, book.id);
        db.prepare(`UPDATE books SET updated_at = unixepoch() WHERE id = ?`).run(book.id);
        db.prepare(`
          INSERT OR REPLACE INTO book_library_memberships (book_id, library_id)
          VALUES (?, ?)
        `).run(book.id, defaultLibrary.id);

        migrated++;
      } catch (err) {
        errors++;
        errorLog.push(`Book ${book.id}: ${err instanceof Error ? err.message : String(err)}`);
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

    return {
      migrated,
      skipped,
      errors,
      errorLog: errorLog.slice(0, 50),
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
      const exclusiveBookIds = (db.prepare(`
        SELECT book_id as id FROM book_library_memberships
        WHERE library_id = ?
          AND book_id NOT IN (
            SELECT book_id FROM book_library_memberships WHERE library_id != ?
          )
      `).all(libraryId, libraryId) as { id: number }[]).map((book) => book.id);

      if (exclusiveBookIds.length > 0) {
        const ph = exclusiveBookIds.map(() => '?').join(',');
        db.prepare(`DELETE FROM book_authors WHERE book_id IN (${ph})`).run(...exclusiveBookIds);
        db.prepare(`DELETE FROM book_genres WHERE book_id IN (${ph})`).run(...exclusiveBookIds);
        db.prepare(`DELETE FROM book_tags WHERE book_id IN (${ph})`).run(...exclusiveBookIds);
        db.prepare(`DELETE FROM books_to_categories WHERE book_id IN (${ph})`).run(...exclusiveBookIds);
        db.prepare(`DELETE FROM book_sections WHERE book_id IN (${ph})`).run(...exclusiveBookIds);
        db.prepare(`DELETE FROM reading_progress WHERE book_id IN (${ph})`).run(...exclusiveBookIds);
        db.prepare(`DELETE FROM bookmarks WHERE book_id IN (${ph})`).run(...exclusiveBookIds);
        db.prepare(`DELETE FROM annotations WHERE book_id IN (${ph})`).run(...exclusiveBookIds);
        db.prepare(`DELETE FROM book_files WHERE book_id IN (${ph})`).run(...exclusiveBookIds);
        db.prepare(`DELETE FROM book_source_inpx WHERE book_id IN (${ph})`).run(...exclusiveBookIds);
        db.prepare(`DELETE FROM book_source_flib WHERE book_id IN (${ph})`).run(...exclusiveBookIds);
        db.prepare(`DELETE FROM book_source_libgen WHERE book_id IN (${ph})`).run(...exclusiveBookIds);
        db.prepare(`DELETE FROM book_source_catalog WHERE book_id IN (${ph})`).run(...exclusiveBookIds);
        db.prepare(`DELETE FROM book_source_filesystem WHERE book_id IN (${ph})`).run(...exclusiveBookIds);
        for (const id of exclusiveBookIds) {
          db.prepare(`INSERT INTO books_fts (books_fts, rowid, title, author_text, series_text) VALUES ('delete', ?, '', '', '')`).run(id);
        }
        db.prepare(`DELETE FROM books WHERE id IN (${ph})`).run(...exclusiveBookIds);
      }

      const result = db.prepare(
        `DELETE FROM book_library_memberships WHERE library_id = ?`
      ).run(libraryId);
      return { deleted: result.changes };
    })();

    return { deleted, libraryName: library.name };
  },
};
