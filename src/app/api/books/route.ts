import { NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { ApiError, parseBoundedInt, parsePositiveInt, withAuthTiming } from '@/libs/apiResponse';
import { formatServerTiming } from '@/libs/serverTiming';
import { isBookListSort } from '@/services/books/bookListSort';
import { decodeBookListCursor } from '@/services/books/bookListCursor';

export const GET = withAuthTiming((request, { auth, timing }) => {
  const { searchParams } = new URL(request.url);
  const q = searchParams.get('q')?.trim() || '';
  const page = parseBoundedInt(searchParams.get('page'), 1, 1, Number.MAX_SAFE_INTEGER);
  const limit = parseBoundedInt(searchParams.get('limit'), 48, 1, 100);
  const sortByParam = searchParams.get('sortBy') || 'year';
  const sortBy = isBookListSort(sortByParam) ? sortByParam : undefined;
  const includeDescription = searchParams.get('includeDescription') !== '0';
  const cursorParam = searchParams.get('cursor');
  let cursor;
  if (cursorParam) {
    try {
      cursor = decodeBookListCursor(cursorParam);
    } catch {
      throw new ApiError('Invalid cursor', 400);
    }
    if (cursor.sort !== (sortBy ?? 'year')) {
      throw new ApiError('Cursor does not match sortBy', 400);
    }
  }

  // Получаем множественные значения фильтров
  const genres = searchParams.getAll('genres');
  const authors = searchParams.getAll('authors');
  const series = searchParams.getAll('series');
  const tags = searchParams.getAll('tags');
  const libraryIdParam = searchParams.get('libraryId');
  const libraryId = parsePositiveInt(libraryIdParam);
  if (libraryIdParam && !libraryId) {
    throw new ApiError('Invalid libraryId', 400);
  }

  const dbStart = performance.now();
  const result = bookService.findCatalog({
    q,
    page,
    limit,
    genres,
    authors,
    series,
    tags,
    sortBy,
    cursor,
    libraryId: libraryId ?? undefined,
    userId: auth.userId,
    includeDescription,
  });
  const dbMs = performance.now() - dbStart;

  const response = NextResponse.json({ ...result, page, limit });
  response.headers.set('Server-Timing', formatServerTiming([
    { name: 'auth', duration: timing.authMs },
    { name: 'db', duration: dbMs },
    { name: 'total', duration: performance.now() - timing.startedAt },
  ]));
  return response;
}, { logLabel: 'Books API error' });
