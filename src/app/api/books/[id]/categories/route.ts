import { NextResponse } from 'next/server';
import { ApiError, readRouteParams, withAuth } from '@/libs/apiResponse';
import { bookService } from '@/services/bookService';

type Params = { id: string };

// GET /api/books/[id]/categories — категории книги
export const GET = withAuth<Params>(async (_req, context) => {
  const { id } = await readRouteParams(context);
  const book = bookService.findByIdOrMd5(id);
  if (!book) throw new ApiError('Book not found', 404);
  const bookId = book.id!;

  return NextResponse.json({ categoryIds: bookService.getBookCategoryIds(bookId) });
}, { logLabel: 'Book categories API error' });

// PUT /api/books/[id]/categories — заменить набор категорий книги
export const PUT = withAuth<Params>(async (req, context) => {
  const { id } = await readRouteParams(context);
  const book = bookService.findByIdOrMd5(id);
  if (!book) throw new ApiError('Book not found', 404);
  const bookId = book.id!;

  const { categoryIds } = await req.json() as { categoryIds: number[] };
  if (!Array.isArray(categoryIds)) {
    throw new ApiError('categoryIds must be an array', 400);
  }

  bookService.replaceBookCategories(bookId, categoryIds);

  return NextResponse.json({ ok: true, categoryIds });
}, { logLabel: 'Update book categories API error' });
