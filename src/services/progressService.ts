import { getDb } from '@/libs/database';

export interface ReadingProgress {
  userId: number;
  bookId: number;
  locationCfi?: string;
  sectionId?: number;
  sectionIndex?: number;
  sectionHref?: string;
  fraction?: number;
  scrollPosition?: number;
  isCompleted?: boolean;
}

interface ReadingProgressRow {
  user_id: number;
  book_id: number;
  location_cfi: string | null;
  section_id: number | null;
  section_index: number | null;
  section_href: string | null;
  fraction: number | null;
  scroll_position: number | null;
  is_completed: number | null;
}

function mapReadingProgress(row: ReadingProgressRow): ReadingProgress {
  return {
    userId: row.user_id,
    bookId: row.book_id,
    locationCfi: row.location_cfi ?? undefined,
    sectionId: row.section_id ?? undefined,
    sectionIndex: row.section_index ?? undefined,
    sectionHref: row.section_href ?? undefined,
    fraction: row.fraction ?? undefined,
    scrollPosition: row.scroll_position ?? undefined,
    isCompleted: !!row.is_completed,
  };
}

export const progressService = {
  /**
   * Сохранить прогресс чтения
   */
  saveProgress(progress: ReadingProgress & { userId: number; bookId: number }): void {
    const db = getDb();

    // Авто-добавление в закладки со статусом "reading",
    // если записи ещё нет или статус "want_to_read"
    const rlRow = db.prepare(
      `SELECT status FROM user_reading_list WHERE user_id = ? AND book_id = ?`
    ).get(progress.userId, progress.bookId) as { status: string } | undefined;

    if (!rlRow || rlRow.status === 'want_to_read') {
      db.prepare(`
        INSERT INTO user_reading_list (user_id, book_id, status, updated_at)
        VALUES (?, ?, 'reading', unixepoch())
        ON CONFLICT(user_id, book_id) DO UPDATE SET status = 'reading', updated_at = unixepoch()
      `).run(progress.userId, progress.bookId);
    }

    // Проверяем, есть ли уже прогресс
    const existing = db.prepare(`
      SELECT * FROM reading_progress
      WHERE user_id = ? AND book_id = ?
    `).get(progress.userId, progress.bookId);
    
    if (existing) {
      // Обновляем существующий прогресс
      db.prepare(`
        UPDATE reading_progress 
        SET location_cfi = COALESCE(?, location_cfi),
            section_id = COALESCE(?, section_id),
            section_index = COALESCE(?, section_index),
            section_href = COALESCE(?, section_href),
            fraction = COALESCE(?, fraction),
            scroll_position = COALESCE(?, scroll_position),
            is_completed = COALESCE(?, is_completed),
            finished_at = CASE WHEN ? = 1 THEN unixepoch() ELSE finished_at END,
            last_read_at = unixepoch()
        WHERE user_id = ? AND book_id = ?
      `).run(
        progress.locationCfi,
        progress.sectionId,
        progress.sectionIndex,
        progress.sectionHref,
        progress.fraction,
        progress.scrollPosition,
        progress.isCompleted == null ? null : (progress.isCompleted ? 1 : 0),
        progress.isCompleted === true ? 1 : 0,
        progress.userId,
        progress.bookId
      );
    } else {
      // Создаём новую запись
      db.prepare(`
        INSERT INTO reading_progress 
        (user_id, book_id, location_cfi, section_id, section_index, section_href, fraction, scroll_position, is_completed, started_at, last_read_at, finished_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, unixepoch(), unixepoch(), CASE WHEN ? = 1 THEN unixepoch() ELSE NULL END)
      `).run(
        progress.userId,
        progress.bookId,
        progress.locationCfi ?? null,
        progress.sectionId ?? null,
        progress.sectionIndex ?? null,
        progress.sectionHref ?? null,
        progress.fraction ?? 0,
        progress.scrollPosition ?? 0,
        progress.isCompleted ? 1 : 0,
        progress.isCompleted ? 1 : 0
      );
    }
  },
  
  /**
   * Получить прогресс чтения
   */
  getProgress(userId: number, bookId: number): ReadingProgress | null {
    const db = getDb();
    const progress = db.prepare(`
      SELECT * FROM reading_progress 
      WHERE user_id = ? AND book_id = ?
    `).get(userId, bookId) as ReadingProgressRow | undefined;
    
    if (!progress) return null;

    return mapReadingProgress(progress);
  },
  
  /**
   * Получить прогресс для нескольких книг (для библиотеки)
   */
  getProgressForBooks(userId: number, bookIds: number[]): Record<number, ReadingProgress> {
    if (bookIds.length === 0) return {};

    const db = getDb();
    const placeholders = bookIds.map(() => '?').join(',');
    const progressList = db.prepare(`
      SELECT * FROM reading_progress 
      WHERE user_id = ? AND book_id IN (${placeholders})
    `).all(userId, ...bookIds) as ReadingProgressRow[];
    
    const result: Record<number, ReadingProgress> = {};
    for (const progress of progressList) {
      result[progress.book_id] = mapReadingProgress(progress);
    }
    
    return result;
  },
  
  /**
   * Отметить книгу как прочитанную
   */
  markAsCompleted(userId: number, bookId: number): void {
    this.saveProgress({
      userId,
      bookId,
      isCompleted: true,
      fraction: 1,
    });
  },
  
  /**
   * Получить список читаемых книг
   */
  getReadingBooks(userId: number): any[] {
    const db = getDb();
    return db.prepare(`
      SELECT rp.*, b.title, b.author, b.cover_path
      FROM reading_progress rp
      JOIN books b ON rp.book_id = b.id
      WHERE rp.user_id = ? AND rp.is_completed = 0 AND b.deleted_at IS NULL
      ORDER BY rp.last_read_at DESC
    `).all(userId) as any[];
  },
};
