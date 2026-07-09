import { NextResponse } from 'next/server';
import { ApiError, readRouteParams, withAuthTiming } from '@/libs/apiResponse';
import { bookService } from '@/services/bookService';
import { materialService } from '@/services/materialService';
import { progressService } from '@/services/progressService';
import { formatServerTiming } from '@/libs/serverTiming';

type Params = { id: string };

export const GET = withAuthTiming<Params>(async (_request, context) => {
  const { id } = await readRouteParams(context);
  const dbStart = performance.now();
  const book = bookService.findByIdOrMd5(id);
  if (!book) {
    throw new ApiError('Book not found', 404);
  }

  const bookId = book.id!;
  const [materials, progress] = [
    materialService.getByBookId(bookId),
    progressService.getProgress(context.auth.userId, bookId),
  ];
  const dbMs = performance.now() - dbStart;

  const response = NextResponse.json({
    book,
    materials,
    progress: progress
      ? {
          locationCfi: progress.locationCfi,
          sectionId: progress.sectionId,
          sectionIndex: progress.sectionIndex,
          sectionHref: progress.sectionHref,
          fraction: progress.fraction,
          scrollPosition: progress.scrollPosition,
          isCompleted: progress.isCompleted,
        }
      : null,
  });
  response.headers.set('Server-Timing', formatServerTiming([
    { name: 'auth', duration: context.timing.authMs },
    { name: 'db', duration: dbMs },
    { name: 'total', duration: performance.now() - context.timing.startedAt },
  ]));
  return response;
}, { logLabel: 'Reader bootstrap error' });
