import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/libs/database';
import { bookService } from '@/services/bookService';
import { requireAuth } from '@/libs/requireAuth';

// GET /api/books/:id/annotations
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; annotationId?: string }> }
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
    const annotations = db.prepare(`
      SELECT * FROM annotations
      WHERE user_id = ? AND book_id = ? AND deleted_at IS NULL
      ORDER BY created_at ASC
    `).all(auth.userId, bookId);

    return NextResponse.json({ annotations });
  } catch (error) {
    console.error('Get annotations error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// POST /api/books/:id/annotations
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; annotationId?: string }> }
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

    const { type, locationCfi, sectionId, text, note, style, color } = await request.json();

    if (!type || !locationCfi) {
      return NextResponse.json(
        { error: 'type and locationCfi are required' },
        { status: 400 }
      );
    }

    const db = getDb();
    const result = db.prepare(`
      INSERT INTO annotations (user_id, book_id, type, location_cfi, section_id, text, note, style, color)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      auth.userId,
      bookId,
      type,
      locationCfi,
      sectionId || null,
      text || null,
      note || null,
      style || null,
      color || null
    );

    return NextResponse.json({
      annotation: {
        id: result.lastInsertRowid,
        userId: auth.userId,
        bookId,
        type,
        locationCfi,
        sectionId,
        text,
        note,
        style,
        color,
      },
    }, { status: 201 });
  } catch (error) {
    console.error('Create annotation error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// PUT /api/books/:id/annotations/:annotationId
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; annotationId?: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id, annotationId } = await params;
    const book = bookService.findByIdOrMd5(id);
    if (!book) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }
    const bookId = book.id!;
    const annId = parseInt(annotationId!, 10);
    if (isNaN(annId)) {
      return NextResponse.json({ error: 'Invalid annotation id' }, { status: 400 });
    }

    const { note, style, color } = await request.json();

    const db = getDb();
    db.prepare(`
      UPDATE annotations
      SET note = COALESCE(?, note),
          style = COALESCE(?, style),
          color = COALESCE(?, color),
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND user_id = ? AND book_id = ?
    `).run(note, style, color, annId, auth.userId, bookId);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Update annotation error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// DELETE /api/books/:id/annotations/:annotationId
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; annotationId?: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id, annotationId } = await params;
    const book = bookService.findByIdOrMd5(id);
    if (!book) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }
    const bookId = book.id!;
    const annId = parseInt(annotationId!, 10);
    if (isNaN(annId)) {
      return NextResponse.json({ error: 'Invalid annotation id' }, { status: 400 });
    }

    const db = getDb();
    db.prepare(`
      UPDATE annotations
      SET deleted_at = strftime('%s', 'now')
      WHERE id = ? AND user_id = ? AND book_id = ?
    `).run(annId, auth.userId, bookId);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Delete annotation error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
