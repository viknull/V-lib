import { NextRequest, NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { requireAuth } from '@/libs/requireAuth';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { searchParams } = new URL(request.url);
    const libraryId = searchParams.get('libraryId') ? Number(searchParams.get('libraryId')) : undefined;

    // Returns genres (full list — small) + counts for authors/series/tags
    return NextResponse.json(bookService.getFiltersMeta(libraryId));
  } catch (error) {
    console.error('Library filters API error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
