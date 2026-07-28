'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { MdClose, MdInfoOutline, MdRefresh, MdStar } from 'react-icons/md';
import type { BookRatingDetails } from '@/types';
import { fetchBookRatingDetails } from '@/app/library/book/[id]/bookDetailApi';
import { formatBookRating, formatRatingCount } from '@/utils/rating';

interface BookRatingDetailsModalProps {
  bookId: number;
  isOpen: boolean;
  onClose: () => void;
}

function formatCalculationValue(value: number): string {
  return value.toLocaleString('ru-RU', { maximumFractionDigits: 3 });
}

function originLabel(details: BookRatingDetails): string {
  if (details.isManual || details.origin === 'manual') return 'Задан вручную';
  if (details.origin === 'inpx-additional') return 'Среднее по дополнительным данным INPX';
  if (details.origin === 'inpx' || details.origin === 'inpx-legacy') return 'Рейтинг из каталога INPX';
  return 'Импортирован из источника';
}

export default function BookRatingDetailsModal({ bookId, isOpen, onClose }: BookRatingDetailsModalProps) {
  const [details, setDetails] = useState<BookRatingDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const requestInFlight = useRef(false);

  const load = useCallback(async () => {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    setLoading(true);
    setError(false);
    try {
      setDetails(await fetchBookRatingDetails(bookId));
    } catch {
      setError(true);
    } finally {
      requestInFlight.current = false;
      setLoading(false);
    }
  }, [bookId]);

  useEffect(() => {
    if (isOpen && !details && !loading && !error) void load();
  }, [details, error, isOpen, load, loading]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const maxBreakdownCount = Math.max(1, ...((details?.reviewBreakdown ?? []).map((item) => item.count)));
  const breakdownRatings = details
    ? [...new Set([5, 4, 3, 2, 1, ...details.reviewBreakdown.map((item) => item.rating)])]
        .sort((left, right) => right - left)
    : [];

  return (
    <div className="modal modal-open z-[70]" role="dialog" aria-modal="true" aria-labelledby="rating-details-title">
      <button className="modal-backdrop cursor-default" aria-label="Закрыть" onClick={onClose} />
      <div className="modal-box relative max-w-lg">
        <button className="btn btn-ghost btn-circle btn-sm absolute right-3 top-3" onClick={onClose} aria-label="Закрыть">
          <MdClose size={20} />
        </button>
        <h2 id="rating-details-title" className="mb-5 pr-10 text-xl font-bold">Как сформирован рейтинг</h2>

        {loading && !details && (
          <div className="flex justify-center py-12"><span className="loading loading-spinner loading-lg" /></div>
        )}

        {error && !details && (
          <div className="py-8 text-center">
            <p className="mb-4 text-sm text-error">Не удалось загрузить данные рейтинга</p>
            <button className="btn btn-outline btn-sm" onClick={() => void load()}>
              <MdRefresh size={18} /> Повторить
            </button>
          </div>
        )}

        {details && (
          <div className="space-y-5">
            <div className="flex items-center gap-4 rounded-xl bg-warning/10 p-4">
              <MdStar size={38} className="shrink-0 text-warning" />
              <div>
                <div className="text-3xl font-bold">{formatBookRating(details.rating)}/5</div>
                <div className="text-sm text-base-content/55">
                  {formatRatingCount(details.ratingCount) ?? originLabel(details)}
                </div>
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-sm font-semibold">Расчёт</h3>
              {details.ratingSum != null && details.ratingCount != null && details.ratingCount > 0 ? (
                <div className="rounded-lg bg-base-200 p-3 text-sm">
                  <div className="font-mono">
                    {formatCalculationValue(details.ratingSum)} ÷ {details.ratingCount} ={' '}
                    {formatCalculationValue(details.ratingSum / details.ratingCount)}
                  </div>
                  <p className="mt-1 text-xs text-base-content/50">
                    Сумма баллов ÷ количество оценок. На экране результат округляется до одного знака.
                  </p>
                </div>
              ) : (
                <p className="text-sm text-base-content/65">{originLabel(details)}</p>
              )}
            </div>

            {details.catalogRating != null && details.ratingSum != null && (
              <div className="flex items-center justify-between rounded-lg border border-base-200 px-3 py-2 text-sm">
                <span className="text-base-content/55">Округлённый LIBRATE в INPX</span>
                <span className="font-semibold">{formatBookRating(details.catalogRating)}/5</span>
              </div>
            )}

            <div>
              <h3 className="mb-2 text-sm font-semibold">Распределение оценок</h3>
              {details.reviewBreakdown.length > 0 ? (
                <div className="space-y-2">
                  {breakdownRatings.map((rating) => {
                    const count = details.reviewBreakdown.find((item) => item.rating === rating)?.count ?? 0;
                    return (
                      <div key={rating} className="grid grid-cols-[2.5rem_1fr_auto] items-center gap-2 text-sm">
                        <span className="flex items-center gap-0.5">{formatBookRating(rating)}<MdStar size={13} className="text-warning" /></span>
                        <div className="h-2 overflow-hidden rounded-full bg-base-200">
                          <div className="h-full rounded-full bg-warning" style={{ width: `${count / maxBreakdownCount * 100}%` }} />
                        </div>
                        <span className="min-w-8 text-right tabular-nums text-base-content/55">{count}</span>
                      </div>
                    );
                  })}
                  {details.ratedReviewCount !== details.ratingCount && (
                    <p className="text-xs text-base-content/45">Показаны только оценки, прикреплённые к загруженным отзывам.</p>
                  )}
                </div>
              ) : (
                <div className="flex gap-2 rounded-lg border border-info/25 bg-info/5 p-3 text-sm text-base-content/65">
                  <MdInfoOutline size={20} className="mt-0.5 shrink-0 text-info" />
                  <p>
                    Источник передаёт только сумму баллов и общее количество. Сколько было оценок 1–5 звёзд, в INPX не указано.
                  </p>
                </div>
              )}
            </div>

            {(details.sourceName || details.sourceType) && (
              <div className="border-t border-base-200 pt-3 text-xs text-base-content/45">
                Источник: {details.sourceName ?? details.sourceType}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
