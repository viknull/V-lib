import { getDb } from '@/libs/database';
import { bookService } from '@/services/bookService';
import { hydrateBookListRows } from '@/services/books/bookListRowHydrator';
import { createBookFtsPrefixQuery } from '@/services/books/bookSearch';
import { getBookListOrder, isBookListSort } from '@/services/books/bookListSort';

export interface FolderBrowserQuery {
  libraryId: number;
  categoryId: number | null;
  page: number;
  limit: number;
  q: string;
  sortBy: string;
}

export interface FolderItem {
  type: 'folder' | 'virtual_folder';
  id: number | null;
  name: string;
  slug: string;
  parentId: number | null;
  bookCount: number;
  directBookCount: number;
  childCount: number;
}

export interface FolderBrowserResult {
  folders: FolderItem[];
  books: any[];
  booksTotal: number;
  page: number;
  limit: number;
}

export const folderService = {
  browse(query: FolderBrowserQuery): FolderBrowserResult {
    const db = getDb();
    const { libraryId, categoryId, page, limit, q, sortBy } = query;
    const normalizedPage = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1;
    const normalizedLimit = Number.isFinite(limit) ? Math.min(100, Math.max(1, Math.floor(limit))) : 48;
    const offset = (normalizedPage - 1) * normalizedLimit;
    const sortOrder = getBookListOrder(isBookListSort(sortBy) ? sortBy : 'title');

    const parentFilter = categoryId == null ? 'c.parent_id IS NULL' : 'c.parent_id = ?';
    const parentParams: number[] = categoryId == null ? [libraryId] : [libraryId, categoryId];

    const foldersQuery = `
      WITH RECURSIVE visible_categories(id) AS (
        SELECT c.id FROM categories c
        WHERE c.library_id = ? AND ${parentFilter}
      ),
      subtree(id, root_id) AS (
        SELECT id, id FROM visible_categories
        UNION ALL
        SELECT c.id, st.root_id
        FROM categories c
        JOIN subtree st ON c.parent_id = st.id
        WHERE c.library_id = ?
      ),
      book_counts AS (
        SELECT st.root_id, COUNT(DISTINCT b.id) as total_books
        FROM subtree st
        LEFT JOIN books_to_categories btc ON btc.category_id = st.id
        LEFT JOIN books b ON b.id = btc.book_id AND b.deleted_at IS NULL
        GROUP BY st.root_id
      ),
      direct_counts AS (
        SELECT vc.id AS category_id, COUNT(b.id) AS direct_book_count
        FROM visible_categories vc
        LEFT JOIN books_to_categories btc ON btc.category_id = vc.id
        LEFT JOIN books b ON b.id = btc.book_id AND b.deleted_at IS NULL
        GROUP BY vc.id
      ),
      child_counts AS (
        SELECT parent_id, COUNT(*) AS child_count
        FROM categories c
        JOIN visible_categories vc ON vc.id = c.parent_id
        WHERE c.library_id = ?
        GROUP BY parent_id
      )
      SELECT
        c.id,
        c.name,
        c.slug,
        c.parent_id,
        c.sort_order,
        COALESCE(bc.total_books, 0) as book_count,
        COALESCE(dc.direct_book_count, 0) as direct_book_count,
        COALESCE(cc.child_count, 0) as child_count
      FROM visible_categories vc
      JOIN categories c ON c.id = vc.id
      LEFT JOIN book_counts bc ON bc.root_id = c.id
      LEFT JOIN direct_counts dc ON dc.category_id = c.id
      LEFT JOIN child_counts cc ON cc.parent_id = c.id
      ORDER BY c.sort_order ASC, c.name ASC
    `;

    const foldersRows = db.prepare(foldersQuery).all(...parentParams, libraryId, libraryId) as any[];

    const folders: FolderItem[] = foldersRows.map((r) => ({
      type: 'folder',
      id: r.id,
      name: r.name,
      slug: r.slug,
      parentId: r.parent_id ?? null,
      bookCount: r.book_count,
      directBookCount: r.direct_book_count,
      childCount: r.child_count,
    }));

    if (categoryId == null) {
      const uncategorizedCount = (db.prepare(`
        SELECT COUNT(*) as c FROM books b
        WHERE b.library_id = ? AND b.deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM books_to_categories btc WHERE btc.book_id = b.id)
      `).get(libraryId) as { c: number }).c;

      if (uncategorizedCount > 0) {
        folders.push({
          type: 'virtual_folder',
          id: null,
          name: 'Без категории',
          slug: '__uncategorized__',
          parentId: null,
          bookCount: uncategorizedCount,
          directBookCount: uncategorizedCount,
          childCount: 0,
        });
      }
    }

    let booksTotal = 0;
    let books: any[] = [];

    if (categoryId != null) {
      const ftsQuery = createBookFtsPrefixQuery(q);
      const searchCond = ftsQuery ? `AND b.id IN (SELECT rowid FROM books_fts WHERE books_fts MATCH ?)` : '';
      const ftsParams = ftsQuery ? [ftsQuery] : [];

      const countRow = db.prepare(`
        SELECT COUNT(*) as c FROM books b
        JOIN books_to_categories btc ON btc.book_id = b.id
        WHERE btc.category_id = ? AND b.library_id = ? AND b.deleted_at IS NULL
        ${searchCond}
      `).get(categoryId, libraryId, ...ftsParams) as { c: number };
      booksTotal = countRow.c;

      if (offset < booksTotal) {
        const useReversePagination = offset > booksTotal / 2;
        const selectionLimit = useReversePagination
          ? Math.min(normalizedLimit, booksTotal - offset)
          : normalizedLimit;
        const selectionOffset = useReversePagination
          ? Math.max(0, booksTotal - offset - normalizedLimit)
          : offset;
        const orderBy = sortOrder.forward('b');
        const innerOrder = (useReversePagination ? sortOrder.reverse : sortOrder.forward)('b2');
        const innerSearchCond = ftsQuery
          ? `AND b2.id IN (SELECT rowid FROM books_fts WHERE books_fts MATCH ?)`
          : '';
        const rawBooks = db.prepare(`
          SELECT b.*, el.code AS _language_code, ep.name AS _publisher_name
          FROM books b
          LEFT JOIN enum_languages el ON el.id = b.language_id
          LEFT JOIN enum_publishers ep ON ep.id = b.publisher_id
          WHERE b.id IN (
            SELECT b2.id
            FROM books b2
            JOIN books_to_categories btc ON btc.book_id = b2.id
            WHERE btc.category_id = ? AND b2.library_id = ? AND b2.deleted_at IS NULL
            ${innerSearchCond}
            ORDER BY ${innerOrder}
            LIMIT ? OFFSET ?
          )
          ORDER BY ${orderBy}
        `).all(categoryId, libraryId, ...ftsParams, selectionLimit, selectionOffset) as any[];
        hydrateBookListRows(db, rawBooks);
        books = rawBooks.map((row) => bookService.mapRow(row));
      }
    }

    return { folders, books, booksTotal, page: normalizedPage, limit: normalizedLimit };
  },
};
