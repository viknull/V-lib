import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { getDb } from '@/libs/database';
import { getDataDir, resolveLibraryPath } from '@/utils/fileUtils';
import { statSync, existsSync } from 'fs';
import { join } from 'path';

/**
 * GET /api/admin/storage-stats
 * Returns per-library stats: book count, total size, and last scan summary.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const db = getDb();

  const libraries = db.prepare(
    `SELECT id, name, slug FROM libraries ORDER BY sort_order ASC`
  ).all() as { id: number; name: string; slug: string }[];

  const stats = libraries.map((lib) => {
    const rootPath = `libraries/${lib.slug}`;
    const rootAbsPath = resolveLibraryPath(rootPath);
    const rootExists = existsSync(rootAbsPath);

    // Book counts from DB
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
    const totalSize = totalSizeRow.s ?? 0;

    // Lost books (in DB but file missing on disk) — sampled, not full scan
    const lostCount = (db.prepare(`
      SELECT COUNT(*) as c
      FROM books b
      JOIN book_library_memberships blm ON blm.book_id = b.id AND blm.library_id = ?
      JOIN book_files bf ON bf.book_id = b.id AND bf.is_primary = 1
      WHERE b.deleted_at IS NULL
        AND bf.file_path NOT LIKE ?
    `).get(lib.id, `${resolveLibraryPath(rootPath)}%`) as { c: number }).c;

    // Last scan job
    const lastJob = db.prepare(`
      SELECT status, added, updated, moved, removed, errors, started_at, completed_at
      FROM scan_jobs WHERE library_id = ?
      ORDER BY created_at DESC LIMIT 1
    `).get(lib.id) as any;

    return {
      libraryId: lib.id,
      librarySlug: lib.slug,
      libraryName: lib.name,
      rootPath,
      rootExists,
      bookCount,
      totalSize,
      lostCount,
      lastScan: lastJob
        ? {
            status: lastJob.status,
            added: lastJob.added,
            updated: lastJob.updated,
            moved: lastJob.moved,
            removed: lastJob.removed,
            errors: lastJob.errors,
            startedAt: lastJob.started_at,
            completedAt: lastJob.completed_at,
          }
        : null,
    };
  });

  // Check whether old storage still exists
  const oldBooksDir = join(getDataDir(), 'books');
  const migrationNeeded = existsSync(oldBooksDir)
    ? (db.prepare(
        `SELECT COUNT(*) as c FROM books WHERE file_path LIKE ? AND deleted_at IS NULL`
      ).get(`${oldBooksDir}%`) as { c: number }).c > 0
    : false;

  return NextResponse.json({ stats, migrationNeeded });
}
