import { NextResponse } from 'next/server';
import {
  ApiError,
  parseBoundedInt,
  parsePositiveInt,
  readRouteParams,
  withAuth,
} from '@/libs/apiResponse';
import { bookReviewService } from '@/services/bookReviewService';

type Params = { id: string };

export const GET = withAuth<Params>(async (request, context) => {
  const { id } = await readRouteParams(context);
  const bookId = parsePositiveInt(id);
  if (!bookId) throw new ApiError('Invalid book ID', 400);

  const offset = parseBoundedInt(request.nextUrl.searchParams.get('offset'), 0, 0, 10_000_000);
  const limit = parseBoundedInt(request.nextUrl.searchParams.get('limit'), 20, 1, 100);
  const page = bookReviewService.getPage(bookId, offset, limit);
  if (!page) throw new ApiError('Book not found', 404);

  return NextResponse.json(page);
}, { logLabel: 'Book reviews API error' });
