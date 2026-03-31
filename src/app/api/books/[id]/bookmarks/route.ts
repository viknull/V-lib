import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/libs/database';
import { bookService } from '@/services/bookService';
import { requireAuth } from '@/libs/requireAuth';

// GET /api/books/:id/bookmarks
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; bookmarkId?: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id } = await params;
    const book = bookService.findByIdOrMd5(id);
    if (!book) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }
    const bookId = book.id!;

    const db = getDb();
    const bookmarks = db.prepare(`
      SELECT * FROM bookmarks
      WHERE user_id = ? AND book_id = ?
      ORDER BY created_at ASC
    `).all(auth.userId, bookId);

    return NextResponse.json({ bookmarks });
  } catch (error) {
    console.error('Get bookmarks error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// POST /api/books/:id/bookmarks
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; bookmarkId?: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id } = await params;
    const book = bookService.findByIdOrMd5(id);
    if (!book) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }
    const bookId = book.id!;

    const { locationCfi, sectionId, label } = await request.json();

    if (!locationCfi) {
      return NextResponse.json(
        { error: 'locationCfi is required' },
        { status: 400 }
      );
    }

    const db = getDb();
    const result = db.prepare(`
      INSERT INTO bookmarks (user_id, book_id, location_cfi, section_id, label)
      VALUES (?, ?, ?, ?, ?)
    `).run(auth.userId, bookId, locationCfi, sectionId || null, label || null);

    return NextResponse.json({
      bookmark: {
        id: result.lastInsertRowid,
        userId: auth.userId,
        bookId,
        locationCfi,
        sectionId,
        label,
      },
    }, { status: 201 });
  } catch (error) {
    console.error('Create bookmark error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// DELETE /api/books/:id/bookmarks/:bookmarkId
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; bookmarkId?: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id, bookmarkId } = await params;
    const book = bookService.findByIdOrMd5(id);
    if (!book) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }
    const bookId = book.id!;
    const bmId = parseInt(bookmarkId!, 10);
    if (isNaN(bmId)) {
      return NextResponse.json({ error: 'Invalid bookmark id' }, { status: 400 });
    }

    const db = getDb();
    const result = db.prepare(`
      DELETE FROM bookmarks
      WHERE id = ? AND user_id = ? AND book_id = ?
    `).run(bmId, auth.userId, bookId);

    if (result.changes === 0) {
      return NextResponse.json(
        { error: 'Bookmark not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Delete bookmark error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
