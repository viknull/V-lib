import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { getDb } from '@/libs/database';
import { bookService } from '@/services/bookService';

/**
 * POST /api/books/:id/move
 *
 * Move a book to a different library (replaces all current memberships).
 * Body: { libraryId: number }
 *
 * To add a book to an additional library without removing existing ones,
 * use POST /api/books/:id/move with { libraryId, mode: "add" }.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const bookId = parseInt(id, 10);
  if (isNaN(bookId)) {
    return NextResponse.json({ error: 'Invalid book id' }, { status: 400 });
  }

  let body: { libraryId?: unknown; mode?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const libraryId = Number(body.libraryId);
  if (!libraryId || isNaN(libraryId)) {
    return NextResponse.json({ error: 'libraryId is required' }, { status: 400 });
  }

  const db = getDb();

  // Validate library exists
  const library = db.prepare(`SELECT id, name, slug FROM libraries WHERE id = ?`).get(libraryId) as
    | { id: number; name: string; slug: string }
    | undefined;
  if (!library) {
    return NextResponse.json({ error: 'Library not found' }, { status: 404 });
  }

  // Validate book exists
  const book = bookService.findById(bookId);
  if (!book) {
    return NextResponse.json({ error: 'Book not found' }, { status: 404 });
  }

  const mode = body.mode === 'add' ? 'add' : 'move';

  if (mode === 'add') {
    bookService.addBookToLibrary(bookId, libraryId);
  } else {
    bookService.moveBookToLibrary(bookId, libraryId);
  }

  return NextResponse.json({
    bookId,
    libraryId: library.id,
    libraryName: library.name,
    librarySlug: library.slug,
    mode,
  });
}
