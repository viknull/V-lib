import { getDb } from '@/libs/database';
import type { BookRatingDetails } from '@/types';

interface BookRatingRow {
  rating: number | null;
  rating_count: number | null;
  rating_origin: string | null;
  rating_is_manual: number;
  rating_source_id: number | null;
  source_name: string | null;
  source_type: string | null;
}

interface AggregateRatingRow {
  rating_sum: number;
  rating_count: number;
}

interface CatalogRatingRow {
  rate: number;
}

interface BreakdownRow {
  rating: number;
  count: number;
}

export const bookRatingService = {
  getDetails(bookId: number): BookRatingDetails | null {
    const db = getDb();
    const book = db.prepare(`
      SELECT book.rating, book.rating_count, book.rating_origin,
        book.rating_is_manual, book.rating_source_id,
        source.name AS source_name, source.type AS source_type
      FROM books book
      LEFT JOIN sources source ON source.id = book.rating_source_id
      WHERE book.id = ? AND book.deleted_at IS NULL
    `).get(bookId) as BookRatingRow | undefined;
    if (!book) return null;

    const aggregate = book.rating_origin === 'inpx-additional'
      ? db.prepare(`
          SELECT rating_sum, rating_count
          FROM book_external_ratings
          WHERE book_id = ?
            AND (? IS NULL OR source_id = ?)
          ORDER BY rating_count DESC, filename
          LIMIT 1
        `).get(bookId, book.rating_source_id, book.rating_source_id) as AggregateRatingRow | undefined
      : undefined;

    const catalog = book.rating_origin?.startsWith('inpx')
      ? db.prepare(`
          SELECT rate
          FROM book_source_inpx_records
          WHERE book_id = ? AND rate IS NOT NULL
            AND (? IS NULL OR source_id = ?)
          ORDER BY id
          LIMIT 1
        `).get(bookId, book.rating_source_id, book.rating_source_id) as CatalogRatingRow | undefined
      : undefined;

    const reviewBreakdown = db.prepare(`
      SELECT rating, COUNT(*) AS count
      FROM book_reviews
      WHERE book_id = ? AND rating IS NOT NULL
      GROUP BY rating
      ORDER BY rating DESC
    `).all(bookId) as BreakdownRow[];

    return {
      rating: book.rating,
      ratingCount: book.rating_count,
      ratingSum: aggregate?.rating_sum ?? null,
      catalogRating: catalog?.rate ?? null,
      origin: book.rating_origin,
      isManual: book.rating_is_manual === 1,
      sourceName: book.source_name,
      sourceType: book.source_type,
      reviewBreakdown,
      ratedReviewCount: reviewBreakdown.reduce((sum, item) => sum + item.count, 0),
    };
  },
};
