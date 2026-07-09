import { NextResponse } from 'next/server';
import { ApiError, readRouteParams, withAuth } from '@/libs/apiResponse';
import { bookCoverVariantService } from '@/services/bookCoverVariantService';

type Params = { id: string };

export const GET = withAuth<Params>(async (_request, context) => {
  const { id } = await readRouteParams(context);
  const bookId = parseInt(id, 10);
  if (isNaN(bookId)) throw new ApiError('Invalid id', 400);

  return NextResponse.json({ variants: await bookCoverVariantService.listVariants(bookId) });
}, { logLabel: '[covers-list] error' });
