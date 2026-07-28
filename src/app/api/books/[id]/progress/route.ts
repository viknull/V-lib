import { NextResponse } from 'next/server';
import { progressService } from '@/services/progressService';
import { bookService } from '@/services/bookService';
import { ApiError, readRouteParams, withAuth } from '@/libs/apiResponse';

type Params = { id: string };

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function nonNegativeInteger(value: unknown): number | undefined {
  const number = finiteNumber(value);
  return number == null ? undefined : Math.max(0, Math.trunc(number));
}

function optionalText(value: unknown, maxLength: number): string | undefined {
  return typeof value === 'string' && value.length > 0
    ? value.slice(0, maxLength)
    : undefined;
}

export const POST = withAuth<Params>(async (request, context) => {
  const { id } = await readRouteParams(context);
  const book = bookService.findByIdOrMd5(id);
  if (!book) {
    throw new ApiError('Book not found', 404);
  }
  const bookId = book.id!;

  const body = await request.json() as Record<string, unknown>;
  const fraction = finiteNumber(body.fraction);
  const scrollPosition = finiteNumber(body.scrollPosition);
  const progress = {
    locationCfi: optionalText(body.cfi ?? body.locationCfi, 65_536),
    sectionId: nonNegativeInteger(body.sectionId),
    sectionIndex: nonNegativeInteger(body.sectionIndex),
    sectionHref: optionalText(body.sectionHref, 8_192),
    fraction: fraction == null ? undefined : Math.min(1, Math.max(0, fraction)),
    scrollPosition: scrollPosition == null ? undefined : Math.max(0, scrollPosition),
    isCompleted: typeof body.isCompleted === 'boolean' ? body.isCompleted : undefined,
  };
  if (Object.values(progress).every((value) => value === undefined)) {
    throw new ApiError('No valid progress fields supplied', 400);
  }

  progressService.saveProgress({
    userId: context.auth.userId,
    bookId,
    ...progress,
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
