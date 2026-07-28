import type { Book } from '@/types';
import { getOrCreateSeriesId } from './bookRelationWriter';

type BookSeriesEntry = NonNullable<Book['seriesList']>[number];

function normalizeSeriesList(seriesList: BookSeriesEntry[]): BookSeriesEntry[] {
  const result: BookSeriesEntry[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < seriesList.length; index++) {
    const series = seriesList[index];
    if (typeof series?.name !== 'string') continue;
    const name = series.name.replace(/\s+/g, ' ').trim();
    if (!name) continue;
    const key = name.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е');
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      name,
      index: series.index,
      position: Number.isInteger(series.position) && series.position > 0
        ? series.position
        : index + 1,
    });
  }
  return result;
}

export function getBookSeriesForCreate(book: Omit<Book, 'id' | 'createdAt' | 'updatedAt'>): BookSeriesEntry[] {
  const seriesList = book.seriesList?.length
    ? book.seriesList
    : book.series
      ? [{ name: book.series, index: book.seriesIndex, position: 1 }]
      : [];
  return normalizeSeriesList(seriesList);
}

export function getBookSeriesForUpdate(existing: Book, updates: Partial<Book>): BookSeriesEntry[] {
  if ('seriesList' in updates) return normalizeSeriesList(updates.seriesList ?? []);
  if ('series' in updates) {
    return normalizeSeriesList(updates.series
      ? [{ name: updates.series, index: updates.seriesIndex ?? existing.seriesIndex, position: 1 }]
      : []);
  }

  const currentSeries = existing.seriesList?.length
    ? existing.seriesList
    : existing.series
      ? [{ name: existing.series, index: existing.seriesIndex, position: 1 }]
      : [];
  return normalizeSeriesList(currentSeries.map((series, index) => index === 0
    ? { ...series, index: updates.seriesIndex }
    : series));
}

export function saveBookSeries(db: any, bookId: number, seriesList: BookSeriesEntry[]): void {
  if (seriesList.length === 0) return;
  const insertSeries = db.prepare(
    `INSERT OR IGNORE INTO book_series (book_id, series_id, series_index, position) VALUES (?, ?, ?, ?)`
  );
  for (const series of normalizeSeriesList(seriesList)) {
    insertSeries.run(
      bookId,
      getOrCreateSeriesId(db, series.name),
      series.index ?? null,
      series.position,
    );
  }
}

export function replaceBookSeries(db: any, bookId: number, seriesList: BookSeriesEntry[]): void {
  db.prepare(`DELETE FROM book_series WHERE book_id = ?`).run(bookId);
  saveBookSeries(db, bookId, seriesList);
}
