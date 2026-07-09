import { NextRequest, NextResponse } from 'next/server';
import { jsonError, parseBoundedInt, parseNullablePositiveInt, parsePositiveInt } from '@/libs/apiResponse';
import { requireAuth } from '@/libs/requireAuth';
import { folderService } from '@/services/folderService';

/**
 * GET /api/folders?libraryId=1&categoryId=null&page=1&limit=48&q=&sortBy=title
 *
 * Возвращает:
 *  - folders: дочерние категории текущей папки с bookCount (через Recursive CTE)
 *  - books: книги непосредственно в текущей категории (пагинированные)
 *  - booksTotal: общее количество книг для пагинации
 */
export async function GET(req: NextRequest) {
  const authResult = await requireAuth(req);
  if (authResult instanceof NextResponse) return authResult;

  const { searchParams } = new URL(req.url);
  const libraryId = parsePositiveInt(searchParams.get('libraryId'));
  const categoryIdParam = searchParams.get('categoryId');
  const categoryId = parseNullablePositiveInt(categoryIdParam);
  const page = parseBoundedInt(searchParams.get('page'), 1, 1, Number.MAX_SAFE_INTEGER);
  const limit = parseBoundedInt(searchParams.get('limit'), 48, 1, 100);
  const q = searchParams.get('q')?.trim() ?? '';
  const sortBy = searchParams.get('sortBy') ?? 'title';

  if (!libraryId) {
    return jsonError('libraryId required');
  }
  if (categoryIdParam && categoryIdParam !== 'null' && !categoryId) {
    return jsonError('Invalid categoryId');
  }

  return NextResponse.json(folderService.browse({
    libraryId,
    categoryId,
    page,
    limit,
    q,
    sortBy,
  }));
}
