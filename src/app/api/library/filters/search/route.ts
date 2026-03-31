import { NextRequest, NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { requireAuth } from '@/libs/requireAuth';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type') as 'authors' | 'series' | 'tags';
    const q = searchParams.get('q')?.trim() || '';
    const libraryId = searchParams.get('libraryId') ? Number(searchParams.get('libraryId')) : undefined;

    if (!type || !['authors', 'series', 'tags'].includes(type)) {
      return NextResponse.json({ error: 'type must be authors, series, or tags' }, { status: 400 });
    }

    const items = bookService.searchFilters(type, q, libraryId);
    return NextResponse.json({ items });
  } catch (error) {
    console.error('Filter search API error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
