import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { ReadingListStatus } from '@/types';
import { readingListService } from '@/services/readingListService';

// GET /api/reading-list?status=reading&q=...&sortBy=...&page=1&limit=50
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') as ReadingListStatus | null;
    const q = searchParams.get('q') ?? '';
    const sortBy = searchParams.get('sortBy') ?? 'updated';
    const page = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10));
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get('limit') ?? '50', 10)));

    if (status && !readingListService.isValidStatus(status)) {
      return NextResponse.json({ error: 'Invalid status' }, { status: 400 });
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
  } catch (error) {
    console.error('reading-list GET error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// POST /api/reading-list  { bookId, status }
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { bookId, status } = await request.json() as { bookId: number; status: ReadingListStatus };

    if (!bookId || !readingListService.isValidStatus(status)) {
      return NextResponse.json({ error: 'Invalid bookId or status' }, { status: 400 });
    }

    if (!readingListService.upsertStatus(auth.userId, bookId, status)) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, status });
  } catch (error) {
    console.error('reading-list POST error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
