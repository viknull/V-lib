import { NextResponse } from 'next/server';
import { ApiError, parsePositiveInt, readRouteParams, withAuth } from '@/libs/apiResponse';
import { bookRatingService } from '@/services/bookRatingService';

type Params = { id: string };

export const GET = withAuth<Params>(async (_request, context) => {
  const { id } = await readRouteParams(context);
  const bookId = parsePositiveInt(id);
  if (!bookId) throw new ApiError('Invalid book ID', 400);

  const details = bookRatingService.getDetails(bookId);
  if (!details) throw new ApiError('Book not found', 404);
  return NextResponse.json(details);
}, { logLabel: 'Book rating API error' });
