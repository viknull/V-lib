'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { MdPersonOutline, MdRateReview, MdRefresh, MdStar } from 'react-icons/md';
import type { BookReview } from '@/types';
import { fetchBookReviews } from '@/app/library/book/[id]/bookDetailApi';
import { formatBookRating } from '@/utils/rating';

const PAGE_SIZE = 20;

interface BookReviewsPanelProps {
  bookId: number;
  active: boolean;
}

function formatReviewDate(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(trimmed);
  if (!match) return trimmed;

  const [, year, month, day, hours, minutes] = match;
  return `${day}.${month}.${year}${hours && minutes ? `, ${hours}:${minutes}` : ''}`;
}

function reviewCountLabel(count: number): string {
  const lastTwoDigits = count % 100;
  if (lastTwoDigits >= 11 && lastTwoDigits <= 14) return 'отзывов';

  const lastDigit = count % 10;
  if (lastDigit === 1) return 'отзыв';
  if (lastDigit >= 2 && lastDigit <= 4) return 'отзыва';
  return 'отзывов';
}

export default function BookReviewsPanel({ bookId, active }: BookReviewsPanelProps) {
  const [reviews, setReviews] = useState<BookReview[]>([]);
  const [total, setTotal] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const requestInFlight = useRef(false);

  const loadReviews = useCallback(async (offset: number) => {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    setLoading(true);
    setError(false);
    try {
      const page = await fetchBookReviews(bookId, offset, PAGE_SIZE);
      setReviews((current) => offset === 0 ? page.reviews : [...current, ...page.reviews]);
      setTotal(page.total);
      setLoaded(true);
    } catch {
      setError(true);
    } finally {
      requestInFlight.current = false;
      setLoading(false);
    }
  }, [bookId]);

  useEffect(() => {
    if (active && !loaded && !loading && !error) void loadReviews(0);
  }, [active, error, loadReviews, loaded, loading]);

  if (!active) return null;

  if (!loaded && loading) {
    return (
      <div className="space-y-4" aria-label="Загрузка отзывов">
        {[0, 1].map((item) => (
          <div key={item} className="rounded-lg border border-base-200 bg-base-100 p-4">
            <div className="skeleton mb-3 h-4 w-40" />
            <div className="skeleton mb-2 h-3 w-full" />
            <div className="skeleton h-3 w-4/5" />
          </div>
        ))}
      </div>
    );
  }

  if (!loaded && error) {
    return (
      <div className="rounded-lg border border-error/30 bg-error/5 p-5 text-center">
        <p className="mb-3 text-sm text-error">Не удалось загрузить отзывы</p>
        <button className="btn btn-outline btn-sm" onClick={() => void loadReviews(0)}>
          <MdRefresh size={18} />
          Повторить
        </button>
      </div>
    );
  }

  if (loaded && total === 0) {
    return (
      <div className="py-8 text-center text-base-content/40">
        <MdRateReview size={36} className="mx-auto mb-2 opacity-50" />
        <p className="text-sm italic">Отзывов пока нет</p>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-3 text-sm text-base-content/50">
        {total.toLocaleString('ru-RU')} {reviewCountLabel(total)}
      </div>
      <div className="space-y-4">
        {reviews.map((review) => {
          const date = formatReviewDate(review.reviewedAt);
          return (
            <article key={review.id} className="rounded-lg border border-base-200 bg-base-100 p-4 shadow-sm">
              <header className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="flex items-center gap-1.5 font-medium text-base-content/80">
                  <MdPersonOutline size={18} className="text-base-content/40" />
                  {review.reviewer || 'Анонимный читатель'}
                </span>
                {date && <time className="text-xs text-base-content/40">{date}</time>}
                {review.rating != null && (
                  <span className="flex items-center gap-0.5 text-xs font-medium text-warning" title="Оценка автора отзыва">
                    <MdStar size={14} />
                    {formatBookRating(review.rating)}/5
                  </span>
                )}
                {review.sourceName && (
                  <span className="badge badge-ghost badge-sm ml-auto">{review.sourceName}</span>
                )}
              </header>
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-base-content/75">
                {review.reviewText}
              </p>
            </article>
          );
        })}
      </div>

      {error && loaded && (
        <p className="mt-4 text-center text-sm text-error">Не удалось загрузить следующую страницу</p>
      )}
      {reviews.length < total && (
        <div className="mt-5 text-center">
          <button
            className="btn btn-outline btn-sm min-w-36"
            disabled={loading}
            onClick={() => void loadReviews(reviews.length)}
          >
            {loading && <span className="loading loading-spinner loading-xs" />}
            Показать ещё
          </button>
        </div>
      )}
    </div>
  );
}
