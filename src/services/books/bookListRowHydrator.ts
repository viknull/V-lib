import type Database from 'better-sqlite3';

type BookListRow = Record<string, any>;

/**
 * Hydrate junction-table data for one page of books with set-based queries.
 *
 * The list mapper still consumes the legacy `_authors` / `_files_json` fields,
 * so this preserves its public shape while avoiding correlated subqueries for
 * every row in a page.
 */
export function hydrateBookListRows(
  db: Database.Database,
  rows: BookListRow[],
  compact = false,
): void {
  if (rows.length === 0) return;

  const ids = rows.map((row) => row.id as number);
  const placeholders = ids.map(() => '?').join(', ');
  const byId = new Map(rows.map((row) => [row.id as number, row]));

  const appendJoined = (field: '_authors' | '_genres' | '_tags', values: { book_id: number; name: string }[]) => {
    const grouped = new Map<number, string[]>();
    for (const value of values) {
      const names = grouped.get(value.book_id) ?? [];
      names.push(value.name);
      grouped.set(value.book_id, names);
    }
    for (const [bookId, names] of grouped) {
      const row = byId.get(bookId);
      if (row) row[field] = names.join('|||');
    }
  };

  appendJoined('_authors', db.prepare(`
    SELECT ba.book_id, ea.name
    FROM book_authors ba
    JOIN enum_authors ea ON ea.id = ba.author_id
    WHERE ba.book_id IN (${placeholders})
    ORDER BY ba.book_id, ba.position
  `).all(...ids) as { book_id: number; name: string }[]);

  appendJoined('_genres', db.prepare(compact ? `
      WITH ranked AS (
        SELECT bg.book_id, eg.name,
               row_number() OVER (PARTITION BY bg.book_id ORDER BY bg.genre_id) AS position
        FROM book_genres bg
        JOIN enum_genres eg ON eg.id = bg.genre_id
        WHERE bg.book_id IN (${placeholders})
      )
      SELECT book_id, name FROM ranked WHERE position <= 4
      ORDER BY book_id, position
    ` : `
      SELECT bg.book_id, eg.name
      FROM book_genres bg
      JOIN enum_genres eg ON eg.id = bg.genre_id
      WHERE bg.book_id IN (${placeholders})
      ORDER BY bg.book_id, bg.genre_id
    `).all(...ids) as { book_id: number; name: string }[]);

  appendJoined('_tags', db.prepare(compact ? `
      WITH ranked AS (
        SELECT bt.book_id, et.name,
               row_number() OVER (PARTITION BY bt.book_id ORDER BY bt.tag_id) AS position
        FROM book_tags bt
        JOIN enum_tags et ON et.id = bt.tag_id
        WHERE bt.book_id IN (${placeholders})
      )
      SELECT book_id, name FROM ranked WHERE position <= 7
      ORDER BY book_id, position
    ` : `
      SELECT bt.book_id, et.name
      FROM book_tags bt
      JOIN enum_tags et ON et.id = bt.tag_id
      WHERE bt.book_id IN (${placeholders})
      ORDER BY bt.book_id, bt.tag_id
    `).all(...ids) as { book_id: number; name: string }[]);

  const seriesByBook = new Map<number, { name: string; index: number | null; position: number }[]>();
  for (const series of db.prepare(`
    SELECT bs.book_id, es.name, bs.series_index, bs.position
    FROM book_series bs
    JOIN enum_series es ON es.id = bs.series_id
    WHERE bs.book_id IN (${placeholders})
      ${compact ? `AND bs.position = (
        SELECT MIN(first_series.position) FROM book_series first_series WHERE first_series.book_id = bs.book_id
      )` : ''}
    ORDER BY bs.book_id, bs.position
  `).all(...ids) as { book_id: number; name: string; series_index: number | null; position: number }[]) {
    const values = seriesByBook.get(series.book_id) ?? [];
    values.push({ name: series.name, index: series.series_index, position: series.position });
    seriesByBook.set(series.book_id, values);
  }
  for (const row of rows) {
    row._series_json = JSON.stringify(seriesByBook.get(row.id) ?? []);
  }

  const filesByBook = new Map<number, {
    formats: string[];
    formatSet: Set<string>;
    primaryPath: string | null;
    primaryFormat: string | null;
    totalSize: number;
  }>();
  for (const file of db.prepare(`
    SELECT book_id, format, file_path, file_size, is_primary
    FROM book_files
    WHERE book_id IN (${placeholders})
      ${compact ? 'AND is_primary = 1' : ''}
    ORDER BY book_id, id
  `).all(...ids) as {
    book_id: number;
    format: string;
    file_path: string;
    file_size: number | null;
    is_primary: number;
  }[]) {
    const current = filesByBook.get(file.book_id) ?? {
      formats: [],
      formatSet: new Set<string>(),
      primaryPath: null,
      primaryFormat: null,
      totalSize: 0,
    };
    if (!current.formatSet.has(file.format)) {
      current.formatSet.add(file.format);
      current.formats.push(file.format);
    }
    if (file.is_primary && current.primaryPath === null) {
      current.primaryPath = file.file_path;
      current.primaryFormat = file.format;
    }
    current.totalSize += file.file_size ?? 0;
    filesByBook.set(file.book_id, current);
  }
  for (const row of rows) {
    const files = filesByBook.get(row.id);
    row._files_json = JSON.stringify({
      formats: files?.formats.join('|||') || null,
      pp: compact ? null : files?.primaryPath ?? null,
      pf: files?.primaryFormat ?? null,
      sz: compact ? 0 : files?.totalSize ?? 0,
    });
  }
}
