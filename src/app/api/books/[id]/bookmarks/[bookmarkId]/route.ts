import { NextResponse } from 'next/server';
import { ApiError, readRouteParams, withAuth } from '@/libs/apiResponse';
import { bookService } from '@/services/bookService';
import { bookNoteService } from '@/services/bookNoteService';

type Params = { id: string; bookmarkId: string };

export const DELETE = withAuth<Params>(async (_request, context) => {
  const { id, bookmarkId } = await readRouteParams(context);
  const book = bookService.findByIdOrMd5(id);
  if (!book?.id) {
    throw new ApiError('Book not found', 404);
  }

  const parsedBookmarkId = Number(bookmarkId);
  if (!Number.isInteger(parsedBookmarkId) || parsedBookmarkId <= 0) {
    throw new ApiError('Invalid bookmark id', 400);
  }

  if (!bookNoteService.deleteBookmark(context.auth.userId, book.id, parsedBookmarkId)) {
    throw new ApiError('Bookmark not found', 404);
  }

  return NextResponse.json({ success: true });
}, { logLabel: 'Delete bookmark error' });
