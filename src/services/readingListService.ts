import { getDb } from '@/libs/database';
import { bookService } from '@/services/bookService';
import { hydrateBookListRows } from '@/services/books/bookListRowHydrator';
import { LIST_BOOK_COLUMNS } from '@/services/books/bookRowMapper';
import { createSqlContainsPattern } from '@/services/books/bookSearch';
import { getBookListOrder } from '@/services/books/bookListSort';
import type { Book, ReadingListStatus } from '@/types';

export interface ReadingListProgress {
  fraction: number | null;
  sectionIndex: number | null;
  lastReadAt: number | null;
  isCompleted: boolean;
}

export type ReadingListBook = Book & {
  readingListStatus: ReadingListStatus;
  readingListCreatedAt: number;
  readingListUpdatedAt: number;
  readingProgress: ReadingListProgress | null;
};

export interface ReadingListQuery {
  userId: number;
  status?: ReadingListStatus | null;
  q?: string;
  sortBy?: string;
  page?: number;
  limit?: number;
}

const VALID_STATUSES: ReadonlySet<ReadingListStatus> = new Set([
  'reading',
  'want_to_read',
  'read',
  'not_interested',
]);

interface ReadingListOrder {
  forward: string;
  reverse: string;
}

const READING_LIST_ORDERS: Record<string, ReadingListOrder> = {
  updated: {
    forward: 'rl.updated_at DESC, b.id DESC',
    reverse: 'rl.updated_at ASC, b.id ASC',
  },
  updated_asc: {
    forward: 'rl.updated_at ASC, b.id ASC',
    reverse: 'rl.updated_at DESC, b.id DESC',
  },
  added: {
    forward: 'rl.created_at DESC, b.id DESC',
    reverse: 'rl.created_at ASC, b.id ASC',
  },
  added_asc: {
    forward: 'rl.created_at ASC, b.id ASC',
    reverse: 'rl.created_at DESC, b.id DESC',
  },
};

const BOOK_SORTS = new Set(['title', 'title_desc', 'year', 'year_asc']);

function isReadingListStatus(value: unknown): value is ReadingListStatus {
  return typeof value === 'string' && VALID_STATUSES.has(value as ReadingListStatus);
}

function getReadingListOrder(sortBy: string | undefined): ReadingListOrder {
  if (sortBy && BOOK_SORTS.has(sortBy)) {
    const order = getBookListOrder(sortBy);
    return { forward: order.forward('b'), reverse: order.reverse('b') };
  }
  return READING_LIST_ORDERS[sortBy ?? 'updated'] ?? READING_LIST_ORDERS.updated;
}

function mapReadingListBook(row: any): ReadingListBook {
  const book = bookService.mapRow(row) as Book;
  return {
    ...book,
    readingListStatus: row._reading_list_status as ReadingListStatus,
    readingListCreatedAt: row.rl_created_at,
    readingListUpdatedAt: row.rl_updated_at,
    readingProgress: row.rp_fraction != null ? {
      fraction: row.rp_fraction,
      sectionIndex: row.rp_section_index,
      lastReadAt: row.rp_last_read_at,
      isCompleted: Boolean(row.rp_is_completed),
    } : null,
  };
}

export const readingListService = {
  validStatuses: VALID_STATUSES,

  isValidStatus(value: unknown): value is ReadingListStatus {
    return isReadingListStatus(value);
  },

  findStatus(userId: number, bookId: number): ReadingListStatus | null {
    const db = getDb();
    const row = db.prepare(`
      SELECT status FROM user_reading_list WHERE user_id = ? AND book_id = ?
    `).get(userId, bookId) as { status: ReadingListStatus } | undefined;
    return row?.status ?? null;
  },

  list(query: ReadingListQuery): { books: ReadingListBook[]; total: number } {
    const db = getDb();
    const page = Number.isFinite(query.page) ? Math.max(1, Math.floor(query.page!)) : 1;
    const limit = Number.isFinite(query.limit) ? Math.min(200, Math.max(1, Math.floor(query.limit!))) : 50;
    const offset = (page - 1) * limit;

    const conditionParts: string[] = [];
    const args: unknown[] = [query.userId];
    conditionParts.push('{readingList}.user_id = ?');

    if (query.status) {
      conditionParts.push('{readingList}.status = ?');
      args.push(query.status);
    }

    const q = query.q?.trim();
    if (q) {
      conditionParts.push('({book}.title LIKE ? ESCAPE \'!\' OR {book}.author LIKE ? ESCAPE \'!\')');
      const like = createSqlContainsPattern(q);
      args.push(like, like);
    }

    const whereFor = (readingListAlias: string, bookAlias: string) => conditionParts
      .map((condition) => condition
        .replaceAll('{readingList}', readingListAlias)
        .replaceAll('{book}', bookAlias))
      .join(' AND ');
    const where = whereFor('rl', 'b');
    const order = getReadingListOrder(query.sortBy);

    const countRow = db.prepare(`
      SELECT COUNT(*) AS cnt
      FROM user_reading_list rl
      JOIN books b ON b.id = rl.book_id AND b.deleted_at IS NULL
      WHERE ${where}
    `).get(...args) as { cnt: number };

    if (offset >= countRow.cnt) return { books: [], total: countRow.cnt };

    const useReversePagination = offset > countRow.cnt / 2;
    const selectionLimit = useReversePagination
      ? Math.min(limit, countRow.cnt - offset)
      : limit;
    const selectionOffset = useReversePagination
      ? Math.max(0, countRow.cnt - offset - limit)
      : offset;
    const innerOrder = (useReversePagination ? order.reverse : order.forward)
      .replaceAll('rl.', 'rl2.')
      .replaceAll('b.', 'b2.');

    const rows = db.prepare(`
      SELECT ${LIST_BOOK_COLUMNS}
        , el.code AS _language_code,
          ep.name AS _publisher_name,
          rl.status AS _reading_list_status,
          rl.created_at AS rl_created_at,
          rl.updated_at AS rl_updated_at,
          rp.fraction AS rp_fraction,
          rp.section_index AS rp_section_index,
          rp.last_read_at AS rp_last_read_at,
          rp.is_completed AS rp_is_completed
      FROM user_reading_list rl
      JOIN books b ON b.id = rl.book_id AND b.deleted_at IS NULL
      LEFT JOIN enum_languages el ON el.id = b.language_id
      LEFT JOIN enum_publishers ep ON ep.id = b.publisher_id
      LEFT JOIN reading_progress rp ON rp.user_id = rl.user_id AND rp.book_id = rl.book_id
      WHERE rl.user_id = ?
        AND b.id IN (
          SELECT b2.id
          FROM user_reading_list rl2
          JOIN books b2 ON b2.id = rl2.book_id AND b2.deleted_at IS NULL
          WHERE ${whereFor('rl2', 'b2')}
          ORDER BY ${innerOrder}
          LIMIT ? OFFSET ?
        )
      ORDER BY ${order.forward}
    `).all(query.userId, ...args, selectionLimit, selectionOffset) as any[];
    hydrateBookListRows(db, rows);

    return { books: rows.map(mapReadingListBook), total: countRow.cnt };
  },

  upsertStatus(userId: number, bookId: number, status: ReadingListStatus): boolean {
    const db = getDb();
    const book = db.prepare(`
      SELECT id FROM books WHERE id = ? AND deleted_at IS NULL
    `).get(bookId);
    if (!book) return false;

    db.prepare(`
      INSERT INTO user_reading_list (user_id, book_id, status, updated_at)
      VALUES (?, ?, ?, unixepoch())
      ON CONFLICT(user_id, book_id)
      DO UPDATE SET status = excluded.status, updated_at = unixepoch()
    `).run(userId, bookId, status);
    return true;
  },

  remove(userId: number, bookId: number): void {
    const db = getDb();
    db.prepare(`
      DELETE FROM user_reading_list WHERE user_id = ? AND book_id = ?
    `).run(userId, bookId);
  },
};
