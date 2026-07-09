import { NextResponse } from 'next/server';
import { ApiError, parsePositiveInt, readRouteParams, withAuth } from '@/libs/apiResponse';
import { bookDetailsService } from '@/services/bookDetailsService';

type Params = { id: string };

export const GET = withAuth<Params>(async (_request, context) => {
  const { id } = await readRouteParams(context);
  const bookId = parsePositiveInt(id);
  if (!bookId) throw new ApiError('Invalid book ID', 400);

  return NextResponse.json(bookDetailsService.getDetails(bookId));
}, { logLabel: 'Book details API error' });
