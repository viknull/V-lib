import { NextResponse } from 'next/server';
import { ApiError, withAuth } from '@/libs/apiResponse';
import { readRequiredBook, type BookRouteParams } from '@/libs/bookRouteGuards';
import { materialService } from '@/services/materialService';

export const POST = withAuth<BookRouteParams>(async (request, context) => {
  const { bookId } = await readRequiredBook(context);
  const { ids } = await request.json();
  if (!Array.isArray(ids)) {
    throw new ApiError('ids must be an array', 400);
  }

  materialService.reorder(bookId, ids);
  return NextResponse.json({ success: true });
}, { logLabel: 'Reorder materials error' });
