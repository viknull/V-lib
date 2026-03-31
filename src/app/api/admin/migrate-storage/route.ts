import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { getDb } from '@/libs/database';
import { getDataDir, sanitizeFilename, resolveUniqueFilename, hashFile } from '@/utils/fileUtils';
import { existsSync, readdirSync } from 'fs';
import { join } from 'path';
import { rename, stat, rmdir } from 'fs/promises';
import { mkdir } from 'fs/promises';

/**
 * POST /api/admin/migrate-storage
 * Migrates files from old data/books/{userId}/{hash}.{ext} structure
 * to new data/libraries/{slug}/_unsorted/{title} - {author}.{ext}.
 * Admin only. Safe to re-run (idempotent on already-migrated files).
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const oldBooksDir = join(getDataDir(), 'books');
  if (!existsSync(oldBooksDir)) {
    return NextResponse.json({ message: 'No old storage found, nothing to migrate.' });
  }

  const db = getDb();

  // Get default library (first by sort_order)
  const defaultLibrary = db.prepare(
    `SELECT id, slug FROM libraries ORDER BY sort_order ASC, id ASC LIMIT 1`
  ).get() as { id: number; slug: string } | undefined;

  if (!defaultLibrary) {
    return NextResponse.json({ error: 'No libraries found' }, { status: 500 });
  }

  const rootPath = `libraries/${defaultLibrary.slug}`;
  const unsortedDir = join(getDataDir(), rootPath, '_unsorted');
  await mkdir(unsortedDir, { recursive: true });

  // Find all books still in the old path pattern (data/books/...)
  // NOTE: legacy columns (hash, file_path, original_filename) are on book_files in current schema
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

      // Get file extension
      const ext = book.file_path.split('.').pop()?.toLowerCase() || '';

      // Build a human-readable filename
      const titlePart = book.title || book.file_path.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || String(book.id);
      const authorPart = book.author;
      let rawName = authorPart
        ? `${titlePart} - ${authorPart}.${ext}`
        : `${titlePart}.${ext}`;

      const safeName = sanitizeFilename(rawName.replace(/\.[^.]+$/, '')) + `.${ext}`;
      const uniqueName = await resolveUniqueFilename(unsortedDir, safeName);
      const newPath = join(unsortedDir, uniqueName);

      // Rehash with SHA-256 (was MD5 before)
      const newHash = await hashFile(book.file_path);
      const fileStat = await stat(book.file_path);
      const fileMtime = Math.floor(fileStat.mtimeMs / 1000);

      // Move the file
      await rename(book.file_path, newPath);

      // Update DB records (file path lives on book_files; library on book_library_memberships)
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
    } catch (err: any) {
      errors++;
      errorLog.push(`Book ${book.id}: ${err?.message || String(err)}`);
    }
  }

  // Try to remove empty old books directories
  try {
    const userDirs = readdirSync(oldBooksDir);
    for (const userDir of userDirs) {
      const dirPath = join(oldBooksDir, userDir);
      try {
        await rmdir(dirPath); // only removes if empty
      } catch {}
    }
    await rmdir(oldBooksDir);
  } catch {}

  return NextResponse.json({
    migrated,
    skipped,
    errors,
    errorLog: errorLog.slice(0, 50), // cap at 50 entries
    oldStorageRemoved: !existsSync(oldBooksDir),
  });
}

/**
 * GET /api/admin/migrate-storage
 * Returns info about the old storage: how many files exist, whether migration is needed.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const oldBooksDir = join(getDataDir(), 'books');
  if (!existsSync(oldBooksDir)) {
    return NextResponse.json({ needed: false, fileCount: 0 });
  }

  const db = getDb();
  const count = (db.prepare(
    `SELECT COUNT(*) as c FROM books WHERE file_path LIKE ? AND deleted_at IS NULL`
  ).get(`${oldBooksDir}%`) as { c: number }).c;

  return NextResponse.json({ needed: count > 0, fileCount: count });
}
