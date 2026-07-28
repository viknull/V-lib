import { normalizeYo } from '@/libs/database';

interface BookFtsIdentity {
  title: string;
  authorText: string;
  seriesText: string;
}

/** Load the complete searchable identity, including every linked author/series. */
export function loadBookFtsIdentity(db: any, bookId: number): BookFtsIdentity | undefined {
  const row = db.prepare(`
    SELECT
      b.title,
      COALESCE((
        SELECT GROUP_CONCAT(ordered_authors.name, ' ')
        FROM (
          SELECT ea.name
          FROM book_authors ba
          JOIN enum_authors ea ON ea.id = ba.author_id
          WHERE ba.book_id = b.id
          ORDER BY ba.position, ea.id
        ) AS ordered_authors
      ), b.author, '') AS author_text,
      COALESCE((
        SELECT GROUP_CONCAT(ordered_series.name, ' ')
        FROM (
          SELECT es.name
          FROM book_series bs
          JOIN enum_series es ON es.id = bs.series_id
          WHERE bs.book_id = b.id
          ORDER BY bs.position, es.id
        ) AS ordered_series
      ), '') AS series_text
    FROM books b
    WHERE b.id = ?
  `).get(bookId) as {
    title: string;
    author_text: string;
    series_text: string;
  } | undefined;

  return row ? {
    title: normalizeYo(row.title),
    authorText: normalizeYo(row.author_text),
    seriesText: normalizeYo(row.series_text),
  } : undefined;
}

export function upsertBookFtsIdentity(db: any, bookId: number): void {
  const identity = loadBookFtsIdentity(db, bookId);
  if (!identity) return;
  db.prepare(`
    INSERT OR REPLACE INTO books_fts (rowid, title, author_text, series_text)
    VALUES (?, ?, ?, ?)
  `).run(bookId, identity.title, identity.authorText, identity.seriesText);
}
