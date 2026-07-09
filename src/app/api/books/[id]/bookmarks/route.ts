import { NextRequest, NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { bookNoteService, BookNoteValidationError } from '@/services/bookNoteService';
import { requireAuth } from '@/libs/requireAuth';

// GET /api/books/:id/bookmarks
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
    const bookId = book.id!;

    return NextResponse.json({ bookmarks: bookNoteService.listBookmarks(auth.userId, bookId) });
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

    const body = await request.json();
    try {
      const bookmark = bookNoteService.createBookmark({
        userId: auth.userId,
        bookId,
        locationCfi: body.locationCfi,
        sectionId: body.sectionId ?? null,
        label: body.label ?? null,
      });
      return NextResponse.json({ bookmark }, { status: 201 });
    } catch (error) {
      if (error instanceof BookNoteValidationError) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      throw error;
    }
  } catch (error) {
    console.error('Create bookmark error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
