import { NextRequest, NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { requireAuth } from '@/libs/requireAuth';

// GET /api/books/:id/sections/:sectionIndex/content
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; sectionIndex: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id, sectionIndex } = await params;
    const index = parseInt(sectionIndex, 10);
    if (isNaN(index)) {
      return NextResponse.json({ error: 'Invalid section index' }, { status: 400 });
    }

    const book = bookService.findByIdOrMd5(id);
    if (!book) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }
    const bookId = book.id!;

    const sections = bookService.getSections(bookId);
    const currentSection = sections.find(s => s.index === index);

    if (!currentSection) {
      return NextResponse.json({ error: 'Section not found' }, { status: 404 });
    }

    return NextResponse.json({
      section: {
        index,
        title: currentSection.title,
        href: currentSection.href,
        cfi: currentSection.cfi,
        size: currentSection.size,
      },
    });
  } catch (error) {
    console.error('Get section error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
