import { NextResponse } from 'next/server';
import { ApiError, readRouteParams, withAuth } from '@/libs/apiResponse';
import { bookService } from '@/services/bookService';
import {
  BookMutationValidationError,
  parseBookCategoryMutation,
} from '@/services/books/bookMutationInput';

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

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new ApiError('Invalid JSON body', 400);
  }
  let categoryIds: number[];
  try {
    categoryIds = parseBookCategoryMutation(body);
  } catch (error) {
    if (error instanceof BookMutationValidationError) {
      throw new ApiError(error.message, 400, error.detail);
    }
    throw error;
  }

  try {
    bookService.replaceBookCategories(bookId, categoryIds);
  } catch (error) {
    if (error instanceof BookMutationValidationError) {
      throw new ApiError(error.message, 400, error.detail);
    }
    throw error;
  }

  return NextResponse.json({ ok: true, categoryIds });
}, { logLabel: 'Update book categories API error' });
