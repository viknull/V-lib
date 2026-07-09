import { NextRequest, NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { requireAuth } from '@/libs/requireAuth';
import { formatServerTiming } from '@/libs/serverTiming';

export async function GET(request: NextRequest) {
  const t0 = performance.now();
  try {
    const authStart = performance.now();
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;
    const authMs = performance.now() - authStart;

    const { searchParams } = new URL(request.url);
    const libraryId = searchParams.get('libraryId') ? Number(searchParams.get('libraryId')) : undefined;

    // Returns genres (full list — small) + counts for authors/series/tags
    const dbStart = performance.now();
    const data = bookService.getFiltersMeta(libraryId);
    const dbMs = performance.now() - dbStart;
    const response = NextResponse.json(data);
    response.headers.set('Server-Timing', formatServerTiming([
      { name: 'auth', duration: authMs },
      { name: 'db', duration: dbMs },
      { name: 'total', duration: performance.now() - t0 },
    ]));
    return response;
  } catch (error) {
    console.error('Library filters API error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
