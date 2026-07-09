import { getDb } from '@/libs/database';
import type { InpxExportBookRow } from './types';

export class InpxExportRepository {
  countBooks(libraryId?: number): number {
    const db = getDb();
    const row = libraryId
      ? db.prepare(`SELECT COUNT(*) AS n FROM books WHERE deleted_at IS NULL AND library_id = ?`).get(libraryId) as { n: number }
      : db.prepare(`SELECT COUNT(*) AS n FROM books WHERE deleted_at IS NULL`).get() as { n: number };
    return row.n;
  }

  listBooksBatch(libraryId: number | undefined, afterId: number, limit: number): InpxExportBookRow[] {
    const db = getDb();
    const libFilter = libraryId ? 'AND b.library_id = @libraryId' : '';
    return db.prepare(`
      SELECT
        b.id,
        b.title,
        b.year,
        b.description,
        b.cover_path,
        el.code AS language,
        (SELECT GROUP_CONCAT(ea.name || '@@' || ba.position ORDER BY ba.position)
         FROM book_authors ba
         JOIN enum_authors ea ON ba.author_id = ea.id
         WHERE ba.book_id = b.id)                                      AS authors_raw,
        (SELECT GROUP_CONCAT(COALESCE(eg.fb2_code, eg.name), ',')
         FROM book_genres bg
         JOIN enum_genres eg ON bg.genre_id = eg.id
         WHERE bg.book_id = b.id)                                      AS genre_codes,
        (SELECT GROUP_CONCAT(et.name, ',')
         FROM book_tags btg
         JOIN enum_tags et ON btg.tag_id = et.id
         WHERE btg.book_id = b.id)                                     AS keywords,
        (SELECT es.name
         FROM book_series bs
         JOIN enum_series es ON bs.series_id = es.id
         WHERE bs.book_id = b.id AND bs.position = 1
         LIMIT 1)                                                       AS series_name,
        (SELECT bs.series_index
         FROM book_series bs
         WHERE bs.book_id = b.id AND bs.position = 1
         LIMIT 1)                                                       AS series_index,
        bf.format,
        bf.file_path,
        bf.file_size,
        bf.source_id,
        s.type   AS source_type,
        s.config AS source_config
      FROM books b
      LEFT JOIN enum_languages el ON b.language_id = el.id
      LEFT JOIN book_files     bf ON b.id = bf.book_id AND bf.is_primary = 1
      LEFT JOIN sources        s  ON bf.source_id = s.id
      WHERE b.deleted_at IS NULL
        AND b.id > @afterId
        ${libFilter}
      ORDER BY b.id
      LIMIT @limit
    `).all({ libraryId, afterId, limit }) as InpxExportBookRow[];
  }
}
