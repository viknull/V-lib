import { NextRequest, NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { requireAuth } from '@/libs/requireAuth';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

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
    });

    return NextResponse.json({ books, total, page, limit });
  } catch (error) {
    console.error('Books API error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
