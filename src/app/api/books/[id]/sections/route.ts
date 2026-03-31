import { NextRequest, NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { requireAuth } from '@/libs/requireAuth';

// GET /api/books/:id/sections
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

    const sections = bookService.getSections(book.id!);
    return NextResponse.json({ sections });
  } catch (error) {
    console.error('Get sections error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
