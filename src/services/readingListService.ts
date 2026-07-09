import { getDb } from '@/libs/database';
import { bookService, RELATION_SUBQUERIES } from '@/services/bookService';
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

const ORDER_BY: Record<string, string> = {
  updated: 'rl.updated_at DESC',
  updated_asc: 'rl.updated_at ASC',
  added: 'rl.created_at DESC',
  added_asc: 'rl.created_at ASC',
  title: 'b.title_sort ASC',
  title_desc: 'b.title_sort DESC',
  year: 'b.year DESC',
  year_asc: 'CASE WHEN b.year IS NULL THEN 1 ELSE 0 END, b.year ASC',
};

function isReadingListStatus(value: unknown): value is ReadingListStatus {
  return typeof value === 'string' && VALID_STATUSES.has(value as ReadingListStatus);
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
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(200, Math.max(1, query.limit ?? 50));
    const offset = (page - 1) * limit;

    const conditions: string[] = ['rl.user_id = ?'];
    const args: unknown[] = [query.userId];

    if (query.status) {
      conditions.push('rl.status = ?');
      args.push(query.status);
    }

    const q = query.q?.trim();
    if (q) {
      conditions.push('(b.title LIKE ? OR b.author LIKE ?)');
      const like = `%${q}%`;
      args.push(like, like);
    }

    const where = conditions.join(' AND ');
    const order = ORDER_BY[query.sortBy ?? 'updated'] ?? ORDER_BY.updated;

    const countRow = db.prepare(`
      SELECT COUNT(*) AS cnt
      FROM user_reading_list rl
      JOIN books b ON b.id = rl.book_id AND b.deleted_at IS NULL
      WHERE ${where}
    `).get(...args) as { cnt: number };

    const rows = db.prepare(`
      SELECT b.* ${RELATION_SUBQUERIES}
        , rl.status AS _reading_list_status,
          rl.created_at AS rl_created_at,
          rl.updated_at AS rl_updated_at,
          rp.fraction AS rp_fraction,
          rp.section_index AS rp_section_index,
          rp.last_read_at AS rp_last_read_at,
          rp.is_completed AS rp_is_completed
      FROM user_reading_list rl
      JOIN books b ON b.id = rl.book_id AND b.deleted_at IS NULL
      LEFT JOIN reading_progress rp ON rp.user_id = rl.user_id AND rp.book_id = rl.book_id
      WHERE ${where}
      ORDER BY ${order}
      LIMIT ? OFFSET ?
    `).all(...args, limit, offset) as any[];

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
