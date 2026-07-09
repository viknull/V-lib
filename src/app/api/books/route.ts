import { NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { withAuthTiming } from '@/libs/apiResponse';
import { formatServerTiming } from '@/libs/serverTiming';

export const GET = withAuthTiming((request, { auth, timing }) => {
  const { searchParams } = new URL(request.url);
  const q = searchParams.get('q')?.trim() || '';
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '48', 10)));
  const sortBy = searchParams.get('sortBy') || 'year';

  // Получаем множественные значения фильтров
  const genres = searchParams.getAll('genres');
  const authors = searchParams.getAll('authors');
  const series = searchParams.getAll('series');
  const tags = searchParams.getAll('tags');
  const libraryIdParam = searchParams.get('libraryId');
  const libraryId = libraryIdParam ? Number(libraryIdParam) : undefined;

  const dbStart = performance.now();
  const { books, total } = bookService.findAll({
    q,
    page,
    limit,
    genres,
    authors,
    series,
    tags,
    sortBy: sortBy as any,
    libraryId,
    userId: auth.userId,
  });
  const dbMs = performance.now() - dbStart;

  const response = NextResponse.json({ books, total, page, limit });
  response.headers.set('Server-Timing', formatServerTiming([
    { name: 'auth', duration: timing.authMs },
    { name: 'db', duration: dbMs },
    { name: 'total', duration: performance.now() - timing.startedAt },
  ]));
  return response;
}, { logLabel: 'Books API error' });
