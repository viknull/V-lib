import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { bookService } from '@/services/bookService';

type Params = { params: Promise<{ id: string }> };

// GET /api/books/[id]/categories — категории книги
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const book = bookService.findByIdOrMd5(id);
  if (!book) return NextResponse.json({ error: 'Book not found' }, { status: 404 });
  const bookId = book.id!;

  return NextResponse.json({ categoryIds: bookService.getBookCategoryIds(bookId) });
}

// PUT /api/books/[id]/categories — заменить набор категорий книги
export async function PUT(req: NextRequest, { params }: Params) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const book = bookService.findByIdOrMd5(id);
  if (!book) return NextResponse.json({ error: 'Book not found' }, { status: 404 });
  const bookId = book.id!;

  const { categoryIds } = await req.json() as { categoryIds: number[] };
  if (!Array.isArray(categoryIds)) {
    return NextResponse.json({ error: 'categoryIds must be an array' }, { status: 400 });
  }

  bookService.replaceBookCategories(bookId, categoryIds);

  return NextResponse.json({ ok: true, categoryIds });
}
