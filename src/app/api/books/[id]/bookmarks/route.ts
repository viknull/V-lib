import { NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { bookNoteService, BookNoteValidationError } from '@/services/bookNoteService';
import { ApiError, readRouteParams, withAuth } from '@/libs/apiResponse';

type Params = { id: string };

function rethrowBookmarkError(error: unknown): never {
  if (error instanceof BookNoteValidationError) {
    throw new ApiError(error.message, 400);
  }
  throw error;
}

// GET /api/books/:id/bookmarks
export const GET = withAuth<Params>(async (_request, context) => {
  const { id } = await readRouteParams(context);
  const book = bookService.findByIdOrMd5(id);
  if (!book) {
    throw new ApiError('Book not found', 404);
  }
  const bookId = book.id!;

  return NextResponse.json({ bookmarks: bookNoteService.listBookmarks(context.auth.userId, bookId) });
}, { logLabel: 'Get bookmarks error' });

// POST /api/books/:id/bookmarks
export const POST = withAuth<Params>(async (request, context) => {
  const { id } = await readRouteParams(context);
  const book = bookService.findByIdOrMd5(id);
  if (!book) {
    throw new ApiError('Book not found', 404);
  }
  const bookId = book.id!;

  const body = await request.json();
  try {
    const bookmark = bookNoteService.createBookmark({
      userId: context.auth.userId,
      bookId,
      locationCfi: body.locationCfi,
      sectionId: body.sectionId ?? null,
      label: body.label ?? null,
    });
    return NextResponse.json({ bookmark }, { status: 201 });
  } catch (error) {
    rethrowBookmarkError(error);
  }
}, { logLabel: 'Create bookmark error' });
