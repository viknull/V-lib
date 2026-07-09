import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { bookService } from '@/services/bookService';
import { bookNoteService } from '@/services/bookNoteService';

type Params = { params: Promise<{ id: string; bookmarkId: string }> };

export async function DELETE(request: NextRequest, { params }: Params) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id, bookmarkId } = await params;
    const book = bookService.findByIdOrMd5(id);
    if (!book?.id) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    const parsedBookmarkId = Number(bookmarkId);
    if (!Number.isInteger(parsedBookmarkId) || parsedBookmarkId <= 0) {
      return NextResponse.json({ error: 'Invalid bookmark id' }, { status: 400 });
    }

    if (!bookNoteService.deleteBookmark(auth.userId, book.id, parsedBookmarkId)) {
      return NextResponse.json({ error: 'Bookmark not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Delete bookmark error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
