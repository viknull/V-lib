import { NextRequest, NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { requireAuth } from '@/libs/requireAuth';
import { materialService } from '@/services/materialService';
import { getDb } from '@/libs/database';
import { unlink } from 'fs/promises';
import { join } from 'path';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id } = await params;
    const book = bookService.findByIdOrMd5(id);
    if (!book) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    return NextResponse.json({ book });
  } catch (error) {
    console.error('Book detail error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id } = await params;
    const existing = bookService.findByIdOrMd5(id);
    if (!existing) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }
    const bookId = existing.id!;

    const body = await request.json();
    const { categoryIds, ...updates } = body;

    const updated = bookService.update(bookId, updates);
    if (!updated) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    if (Array.isArray(categoryIds)) {
      const db = getDb();
      db.transaction(() => {
        db.prepare(`DELETE FROM books_to_categories WHERE book_id = ?`).run(bookId);
        for (const catId of categoryIds as number[]) {
          db.prepare(`INSERT OR IGNORE INTO books_to_categories (book_id, category_id) VALUES (?, ?)`)
            .run(bookId, catId);
        }
      })();
    }

    return NextResponse.json({ book: updated });
  } catch (error) {
    console.error('Update book error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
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

    const hard = new URL(request.url).searchParams.get('hard') === 'true';
    const success = bookService.delete(bookId, hard);
    if (!success) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    if (hard) {
      await materialService.deleteByBookId(bookId);
      if (book.primaryFilePath) await unlink(book.primaryFilePath).catch(() => {});
      if (book.coverPath) {
        const coverFile = join(process.cwd(), 'data', 'covers', `${book.id}.jpg`);
        await unlink(coverFile).catch(() => {});
      }
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Delete book error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
