import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { getDb, normalizeYo } from '@/libs/database';
import { bookService, RELATION_SUBQUERIES } from '@/services/bookService';

const SORT_MAP: Record<string, string> = {
  title:        'b.title_sort ASC',
  title_desc:   'b.title_sort DESC',
  author:       'b.author_sort ASC, b.title_sort ASC',
  author_desc:  'b.author_sort DESC, b.title_sort ASC',
  newest:       'b.year DESC, b.title_sort ASC',
  oldest:       'b.year ASC, b.title_sort ASC',
  dateAdded:    'b.date_added DESC',
  dateAdded_asc:'b.date_added ASC',
};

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
  const libraryId = Number(searchParams.get('libraryId') ?? 0);
  const categoryIdParam = searchParams.get('categoryId');
  const categoryId = categoryIdParam && categoryIdParam !== 'null' ? Number(categoryIdParam) : null;
  const page = Math.max(1, Number(searchParams.get('page') ?? 1));
  const limit = Math.min(100, Math.max(1, Number(searchParams.get('limit') ?? 48)));
  const offset = (page - 1) * limit;
  const q = searchParams.get('q')?.trim() ?? '';
  const sortBy = searchParams.get('sortBy') ?? 'title';
  const orderBy = SORT_MAP[sortBy] ?? SORT_MAP.title;

  if (!libraryId) {
    return NextResponse.json({ error: 'libraryId required' }, { status: 400 });
  }

  const db = getDb();

  // ── 1. Дочерние папки с подсчётом книг через Recursive CTE ──────────────
  // Note: books table has no user_id column — filter by library_id only
  //
  // Для каждой папки считаем:
  //   directBookCount — книги прямо в ней
  //   bookCount       — книги во всём поддереве (рекурсивно)
  //   childCount      — количество вложенных папок
  //
  const parentFilter = categoryId == null ? 'parent_id IS NULL' : 'parent_id = ?';
  const parentParams: any[] = categoryId == null ? [libraryId] : [libraryId, categoryId];

  const foldersQuery = `
    WITH RECURSIVE subtree(id, root_id) AS (
      SELECT id, id FROM categories WHERE library_id = ?
      UNION ALL
      SELECT c.id, st.root_id
      FROM categories c
      JOIN subtree st ON c.parent_id = st.id
    ),
    book_counts AS (
      SELECT st.root_id, COUNT(DISTINCT btc.book_id) as total_books
      FROM subtree st
      LEFT JOIN books_to_categories btc ON btc.category_id = st.id
      LEFT JOIN books b ON b.id = btc.book_id AND b.deleted_at IS NULL
      GROUP BY st.root_id
    )
    SELECT
      c.id,
      c.name,
      c.slug,
      c.parent_id,
      c.sort_order,
      COALESCE(bc.total_books, 0) as book_count,
      (
        SELECT COUNT(DISTINCT btc2.book_id)
        FROM books_to_categories btc2
        JOIN books b2 ON b2.id = btc2.book_id AND b2.deleted_at IS NULL
        WHERE btc2.category_id = c.id
      ) as direct_book_count,
      (SELECT COUNT(*) FROM categories cc WHERE cc.parent_id = c.id) as child_count
    FROM categories c
    LEFT JOIN book_counts bc ON bc.root_id = c.id
    WHERE c.library_id = ? AND c.${parentFilter}
    ORDER BY c.sort_order ASC, c.name ASC
  `;

  const foldersRows = db.prepare(foldersQuery).all(libraryId, ...parentParams) as any[];

  const folders = foldersRows.map((r) => ({
    type: 'folder' as const,
    id: r.id,
    name: r.name,
    slug: r.slug,
    parentId: r.parent_id ?? null,
    bookCount: r.book_count,
    directBookCount: r.direct_book_count,
    childCount: r.child_count,
  }));

  // ── 2. Виртуальная папка "Без категории" (только на корневом уровне) ─────
  if (categoryId == null) {
    const uncategorizedCount = (db.prepare(`
      SELECT COUNT(*) as c FROM books
      WHERE library_id = ? AND deleted_at IS NULL
        AND id NOT IN (SELECT book_id FROM books_to_categories)
    `).get(libraryId) as { c: number }).c;

    if (uncategorizedCount > 0) {
      folders.push({
        type: 'virtual_folder' as any,
        id: null as any,
        name: 'Без категории',
        slug: '__uncategorized__',
        parentId: null,
        bookCount: uncategorizedCount,
        directBookCount: uncategorizedCount,
        childCount: 0,
      });
    }
  }

  // ── 3. Книги в текущей категории (пагинация) ─────────────────────────────
  let booksTotal = 0;
  let books: any[] = [];

  if (categoryId == null) {
    // На корне книги не показываем — только папки
  } else {
    const searchCond = q ? `AND b.id IN (SELECT rowid FROM books_fts WHERE books_fts MATCH ?)` : '';
    const ftsQuery = q ? normalizeYo(q.replace(/['"*(),:;!?@#$%^&{}[\]\\/<>~`+=-]/g, '').trim()).split(/\s+/).map(w => `${w}*`).join(' ') : '';
    const searchParams = q && ftsQuery ? [ftsQuery] : [];

    const countRow = db.prepare(`
      SELECT COUNT(*) as c FROM books b
      JOIN books_to_categories btc ON btc.book_id = b.id
      WHERE btc.category_id = ? AND b.library_id = ? AND b.deleted_at IS NULL
      ${searchCond}
    `).get(categoryId, libraryId, ...searchParams) as { c: number };
    booksTotal = countRow.c;

    const rawBooks = db.prepare(`
      SELECT b.* ${RELATION_SUBQUERIES} FROM books b
      JOIN books_to_categories btc ON btc.book_id = b.id
      WHERE btc.category_id = ? AND b.library_id = ? AND b.deleted_at IS NULL
      ${searchCond}
      ORDER BY ${orderBy}
      LIMIT ? OFFSET ?
    `).all(categoryId, libraryId, ...searchParams, limit, offset) as any[];
    books = rawBooks.map((row) => bookService.mapRow(row));
  }

  return NextResponse.json({ folders, books, booksTotal, page, limit });
}
