import { NextResponse } from 'next/server';
import { ApiError, parsePositiveInt, readRouteParams, withAuth } from '@/libs/apiResponse';
import { bookService } from '@/services/bookService';
import { libraryService } from '@/services/libraryService';

type Params = { id: string };

/**
 * POST /api/books/:id/move
 *
 * Move a book to a different library.
 * Body: { libraryId: number }
 */
export const POST = withAuth<Params>(async (req, context) => {
  const { id } = await readRouteParams(context);
  const bookId = parsePositiveInt(id);
  if (!bookId) throw new ApiError('Invalid book id', 400);

  let body: { libraryId?: unknown; mode?: unknown };
  try {
    body = await req.json();
  } catch {
    throw new ApiError('Invalid JSON', 400);
  }

  const libraryId = parsePositiveInt(String(body.libraryId ?? ''));
  if (!libraryId) {
    throw new ApiError('libraryId is required', 400);
  }

  const library = libraryService.findById(libraryId);
  if (!library) {
    throw new ApiError('Library not found', 404);
  }

  // Validate book exists
  const book = bookService.findById(bookId);
  if (!book) {
    throw new ApiError('Book not found', 404);
  }

  bookService.moveBookToLibrary(bookId, libraryId);

  return NextResponse.json({
    bookId,
    libraryId: library.id,
    libraryName: library.name,
    librarySlug: library.slug,
    mode: 'move',
  });
}, { logLabel: 'Move book API error' });
