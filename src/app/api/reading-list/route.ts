import { NextResponse } from 'next/server';
import { ApiError, parseBoundedInt, withAuth } from '@/libs/apiResponse';
import { ReadingListStatus } from '@/types';
import { readingListService } from '@/services/readingListService';

// GET /api/reading-list?status=reading&q=...&sortBy=...&page=1&limit=50
export const GET = withAuth((request, { auth }) => {
  const { searchParams } = new URL(request.url);
  const status = searchParams.get('status') as ReadingListStatus | null;
  const q = searchParams.get('q') ?? '';
  const sortBy = searchParams.get('sortBy') ?? 'updated';
  const page = parseBoundedInt(searchParams.get('page'), 1, 1, Number.MAX_SAFE_INTEGER);
  const limit = parseBoundedInt(searchParams.get('limit'), 50, 1, 200);

  if (status && !readingListService.isValidStatus(status)) {
    throw new ApiError('Invalid status', 400);
  }

  const { books, total } = readingListService.list({
    userId: auth.userId,
    status,
    q,
    sortBy,
    page,
    limit,
  });

  return NextResponse.json({ books, total });
}, { logLabel: 'reading-list GET error' });

// POST /api/reading-list  { bookId, status }
export const POST = withAuth(async (request, { auth }) => {
  const { bookId, status } = await request.json() as { bookId: number; status: ReadingListStatus };

  if (!bookId || !readingListService.isValidStatus(status)) {
    throw new ApiError('Invalid bookId or status', 400);
  }

  if (!readingListService.upsertStatus(auth.userId, bookId, status)) {
    throw new ApiError('Book not found', 404);
  }

  return NextResponse.json({ success: true, status });
}, { logLabel: 'reading-list POST error' });
