import { NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { withAuthTiming } from '@/libs/apiResponse';
import { formatServerTiming } from '@/libs/serverTiming';

export const GET = withAuthTiming((request, { timing }) => {
  const { searchParams } = new URL(request.url);
  const libraryId = searchParams.get('libraryId') ? Number(searchParams.get('libraryId')) : undefined;

  // Returns genres (full list — small) + counts for authors/series/tags
  const dbStart = performance.now();
  const data = bookService.getFiltersMeta(libraryId);
  const dbMs = performance.now() - dbStart;
  const response = NextResponse.json(data);
  response.headers.set('Server-Timing', formatServerTiming([
    { name: 'auth', duration: timing.authMs },
    { name: 'db', duration: dbMs },
    { name: 'total', duration: performance.now() - timing.startedAt },
  ]));
  return response;
}, { logLabel: 'Library filters API error' });
