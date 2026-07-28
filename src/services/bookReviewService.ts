import { getDb } from '@/libs/database';
import type { BookReview, BookReviewPage } from '@/types';
import { normalizeReviewText } from '@/utils/reviewText';

interface ReviewRow {
  id: number;
  reviewer: string | null;
  review_text: string;
  reviewed_at: string | null;
  source_name: string | null;
  rating: number | null;
}

interface CountRow {
  total: number;
}

export const bookReviewService = {
  getPage(bookId: number, offset: number, limit: number): BookReviewPage | null {
    const db = getDb();
    const bookExists = db.prepare(`
      SELECT 1
      FROM books
      WHERE id = ? AND deleted_at IS NULL
    `).get(bookId);
    if (!bookExists) return null;

    const { total } = db.prepare(`
      SELECT COUNT(*) AS total
      FROM book_reviews
      WHERE book_id = ?
    `).get(bookId) as CountRow;

    const rows = db.prepare(`
      SELECT review.id, review.reviewer, review.review_text, review.reviewed_at, review.rating,
        source.name AS source_name
      FROM book_reviews review
      LEFT JOIN sources source ON source.id = review.source_id
      WHERE review.book_id = ?
      ORDER BY review.reviewed_at DESC, review.id DESC
      LIMIT ? OFFSET ?
    `).all(bookId, limit, offset) as ReviewRow[];

    const reviews: BookReview[] = rows.map((row) => ({
      id: row.id,
      reviewer: row.reviewer,
      reviewText: normalizeReviewText(row.review_text),
      reviewedAt: row.reviewed_at,
      sourceName: row.source_name,
      rating: row.rating,
    }));

    return {
      reviews,
      total,
      offset,
      limit,
      hasMore: offset + reviews.length < total,
    };
  },
};
