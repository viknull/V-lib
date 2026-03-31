import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { getDb } from '@/libs/database';

/**
 * DELETE /api/admin/clear-books?libraryId=X
 * Hard-deletes all book records for a library from the database.
 * Does NOT touch files on disk. Admin only.
 */
export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const libraryId = req.nextUrl.searchParams.get('libraryId');
  if (!libraryId || isNaN(Number(libraryId))) {
    return NextResponse.json({ error: 'libraryId is required' }, { status: 400 });
  }

  const db = getDb();

  const library = db.prepare(`SELECT id, name FROM libraries WHERE id = ?`).get(Number(libraryId)) as
    | { id: number; name: string }
    | undefined;

  if (!library) {
    return NextResponse.json({ error: 'Library not found' }, { status: 404 });
  }

  const { deleted } = db.transaction(() => {
    // Books that exist ONLY in this library (not in any other) are hard-deleted.
    // Books that also belong to other libraries just lose this membership.
    const exclusiveBookIds = (db.prepare(`
      SELECT book_id as id FROM book_library_memberships
      WHERE library_id = ?
        AND book_id NOT IN (
          SELECT book_id FROM book_library_memberships WHERE library_id != ?
        )
    `).all(Number(libraryId), Number(libraryId)) as { id: number }[]).map(b => b.id);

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
      for (const id of exclusiveBookIds) {
        db.prepare(`INSERT INTO books_fts (books_fts, rowid, title, author_text, series_text) VALUES ('delete', ?, '', '', '')`).run(id);
      }
      db.prepare(`DELETE FROM books WHERE id IN (${ph})`).run(...exclusiveBookIds);
    }

    // Remove memberships for all books in this library (cascades on exclusive ones above)
    const result = db.prepare(
      `DELETE FROM book_library_memberships WHERE library_id = ?`
    ).run(Number(libraryId));
    return { deleted: result.changes };
  })();

  return NextResponse.json({ deleted, libraryName: library.name });
}
