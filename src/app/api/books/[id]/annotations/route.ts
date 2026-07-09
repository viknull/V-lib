import { NextRequest, NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { bookNoteService, BookNoteValidationError } from '@/services/bookNoteService';
import { requireAuth } from '@/libs/requireAuth';

// GET /api/books/:id/annotations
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

    return NextResponse.json({ annotations: bookNoteService.listAnnotations(auth.userId, bookId) });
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
      const annotation = bookNoteService.createAnnotation({
        userId: auth.userId,
        bookId,
        type: body.type,
        locationCfi: body.locationCfi,
        sectionId: body.sectionId ?? null,
        text: body.text ?? null,
        note: body.note ?? null,
        style: body.style ?? null,
        color: body.color ?? null,
      });
      return NextResponse.json({ annotation }, { status: 201 });
    } catch (error) {
      if (error instanceof BookNoteValidationError) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      throw error;
    }
  } catch (error) {
    console.error('Create annotation error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
