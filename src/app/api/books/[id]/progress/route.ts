import { NextResponse } from 'next/server';
import { progressService } from '@/services/progressService';
import { bookService } from '@/services/bookService';
import { ApiError, readRouteParams, withAuth } from '@/libs/apiResponse';

type Params = { id: string };

export const POST = withAuth<Params>(async (request, context) => {
  const { id } = await readRouteParams(context);
  const book = bookService.findByIdOrMd5(id);
  if (!book) {
    throw new ApiError('Book not found', 404);
  }
  const bookId = book.id!;

  const body = await request.json();
  progressService.saveProgress({
    userId: context.auth.userId,
    bookId,
    locationCfi: body.cfi,
    sectionId: body.sectionId,
    sectionIndex: body.sectionIndex,
    sectionHref: body.sectionHref,
    fraction: body.fraction,
    scrollPosition: body.scrollPosition,
    isCompleted: body.isCompleted,
  });

  return NextResponse.json({ success: true });
}, { logLabel: 'Save progress error' });

export const GET = withAuth<Params>(async (_request, context) => {
  const { id } = await readRouteParams(context);
  const book = bookService.findByIdOrMd5(id);
  if (!book) {
    throw new ApiError('Book not found', 404);
  }
  const bookId = book.id!;

  const progress = progressService.getProgress(context.auth.userId, bookId);

  if (!progress) {
    return NextResponse.json({ progress: null });
  }

  return NextResponse.json({
    progress: {
      locationCfi: progress.locationCfi,
      sectionId: progress.sectionId,
      sectionIndex: progress.sectionIndex,
      sectionHref: progress.sectionHref,
      fraction: progress.fraction,
      scrollPosition: progress.scrollPosition,
      isCompleted: progress.isCompleted,
    },
  });
}, { logLabel: 'Get progress error' });
