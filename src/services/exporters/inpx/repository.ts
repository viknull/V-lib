import type Database from 'better-sqlite3';
import { getDb } from '@/libs/database';
import type { InpxExportBookRow } from './types';

const RELATION_CHUNK_SIZE = 500;

type RelationRow = { bookId: number; name: string; position?: number; seriesIndex?: number | null };

interface RelationStatements {
  authors: Database.Statement;
  genres: Database.Statement;
  tags: Database.Statement;
  series: Database.Statement;
}

export interface InpxExportSnapshot {
  totalBooks: number;
  maxBookId: number;
}

/**
 * Reads an export page in a fixed number of relation queries.
 *
 * The previous query ran five correlated aggregate subqueries per book. For a
 * 500k catalog that means millions of index probes and temporary GROUP_CONCAT
 * sorts. Hydrating relations by page keeps memory bounded and lets SQLite scan
 * each junction table once per chunk.
 */
export class InpxExportRepository {
  private readonly db: Database.Database;
  private readonly snapshotAll: Database.Statement;
  private readonly snapshotLibrary: Database.Statement;
  private readonly listAll: Database.Statement;
  private readonly listLibrary: Database.Statement;
  private readonly relationStatements = new Map<number, RelationStatements>();

  constructor(database: Database.Database = getDb()) {
    this.db = database;
    this.snapshotAll = this.db.prepare(
      'SELECT COUNT(*) AS totalBooks, COALESCE(MAX(id), 0) AS maxBookId FROM books WHERE deleted_at IS NULL',
    );
    this.snapshotLibrary = this.db.prepare(
      'SELECT COUNT(*) AS totalBooks, COALESCE(MAX(id), 0) AS maxBookId FROM books WHERE deleted_at IS NULL AND library_id = ?',
    );
    this.listAll = this.db.prepare([
    'SELECT',
    '  b.id, b.title, b.year, b.rating, b.description, b.cover_path,',
    '  el.code AS language,',
    '  NULL AS authors_raw, NULL AS genre_codes, NULL AS keywords,',
    '  NULL AS series_name, NULL AS series_index,',
    '  bf.format, bf.file_path, bf.file_size, bf.source_id,',
    '  s.type AS source_type, s.config AS source_config',
    'FROM books b',
    'LEFT JOIN enum_languages el ON b.language_id = el.id',
    'LEFT JOIN book_files bf ON b.id = bf.book_id AND bf.is_primary = 1',
    'LEFT JOIN sources s ON bf.source_id = s.id',
    'WHERE b.deleted_at IS NULL AND b.id > ? AND b.id <= ?',
    'ORDER BY b.id',
    'LIMIT ?',
    ].join('\n'));
    this.listLibrary = this.db.prepare([
    'SELECT',
    '  b.id, b.title, b.year, b.rating, b.description, b.cover_path,',
    '  el.code AS language,',
    '  NULL AS authors_raw, NULL AS genre_codes, NULL AS keywords,',
    '  NULL AS series_name, NULL AS series_index,',
    '  bf.format, bf.file_path, bf.file_size, bf.source_id,',
    '  s.type AS source_type, s.config AS source_config',
    'FROM books b',
    'LEFT JOIN enum_languages el ON b.language_id = el.id',
    'LEFT JOIN book_files bf ON b.id = bf.book_id AND bf.is_primary = 1',
    'LEFT JOIN sources s ON bf.source_id = s.id',
    'WHERE b.deleted_at IS NULL AND b.library_id = ? AND b.id > ? AND b.id <= ?',
    'ORDER BY b.id',
    'LIMIT ?',
    ].join('\n'));
  }

  createSnapshot(libraryId?: number): InpxExportSnapshot {
    const row = libraryId
      ? this.snapshotLibrary.get(libraryId) as InpxExportSnapshot
      : this.snapshotAll.get() as InpxExportSnapshot;
    return row;
  }

  listBooksBatch(
    libraryId: number | undefined,
    afterId: number,
    maxBookId: number,
    limit: number,
  ): InpxExportBookRow[] {
    const rows = (libraryId
      ? this.listLibrary.all(libraryId, afterId, maxBookId, limit)
      : this.listAll.all(afterId, maxBookId, limit)) as InpxExportBookRow[];
    this.hydrateRelations(rows);
    return rows;
  }

  private hydrateRelations(rows: InpxExportBookRow[]): void {
    for (let start = 0; start < rows.length; start += RELATION_CHUNK_SIZE) {
      const chunk = rows.slice(start, start + RELATION_CHUNK_SIZE);
      const ids = chunk.map((row) => row.id);
      const statements = this.getRelationStatements(ids.length);

      const authors = statements.authors.all(...ids) as RelationRow[];
      const genres = statements.genres.all(...ids) as RelationRow[];
      const tags = statements.tags.all(...ids) as RelationRow[];
      const series = statements.series.all(...ids) as RelationRow[];

      const authorsByBook = this.groupNames(authors, (row) => row.name + '@@' + row.position);
      const genresByBook = this.groupNames(genres, (row) => row.name);
      const tagsByBook = this.groupNames(tags, (row) => row.name);
      const seriesByBook = new Map<number, RelationRow>();
      for (const relation of series) {
        if (!seriesByBook.has(relation.bookId)) seriesByBook.set(relation.bookId, relation);
      }

      for (const row of chunk) {
        row.authors_raw = authorsByBook.get(row.id)?.join('||') ?? null;
        row.genre_codes = genresByBook.get(row.id)?.join(',') ?? null;
        row.keywords = tagsByBook.get(row.id)?.join(',') ?? null;
        const seriesRow = seriesByBook.get(row.id);
        row.series_name = seriesRow?.name ?? null;
        row.series_index = seriesRow?.seriesIndex ?? null;
      }
    }
  }

  private getRelationStatements(rowCount: number): RelationStatements {
    const cached = this.relationStatements.get(rowCount);
    if (cached) return cached;
    const placeholders = Array(rowCount).fill('?').join(',');
    const statements: RelationStatements = {
      authors: this.db.prepare(
        'SELECT ba.book_id AS bookId, ea.name, ba.position ' +
        'FROM book_authors ba JOIN enum_authors ea ON ea.id = ba.author_id ' +
        'WHERE ba.book_id IN (' + placeholders + ') ORDER BY ba.book_id, ba.position',
      ),
      genres: this.db.prepare(
        'SELECT bg.book_id AS bookId, COALESCE(eg.fb2_code, eg.name) AS name ' +
        'FROM book_genres bg JOIN enum_genres eg ON eg.id = bg.genre_id ' +
        'WHERE bg.book_id IN (' + placeholders + ') ORDER BY bg.book_id, eg.id',
      ),
      tags: this.db.prepare(
        'SELECT bt.book_id AS bookId, et.name ' +
        'FROM book_tags bt JOIN enum_tags et ON et.id = bt.tag_id ' +
        'WHERE bt.book_id IN (' + placeholders + ') ORDER BY bt.book_id, et.id',
      ),
      series: this.db.prepare(
        'SELECT bs.book_id AS bookId, es.name, bs.series_index AS seriesIndex ' +
        'FROM book_series bs JOIN enum_series es ON es.id = bs.series_id ' +
        'WHERE bs.book_id IN (' + placeholders + ') AND bs.position = 1 ' +
        'ORDER BY bs.book_id, bs.series_id',
      ),
    };
    this.relationStatements.set(rowCount, statements);
    return statements;
  }

  private groupNames(rows: RelationRow[], toValue: (row: RelationRow) => string): Map<number, string[]> {
    const grouped = new Map<number, string[]>();
    for (const row of rows) {
      const values = grouped.get(row.bookId) || [];
      values.push(toValue(row));
      grouped.set(row.bookId, values);
    }
    return grouped;
  }
}
