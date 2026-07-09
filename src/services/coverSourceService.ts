import { getDb } from '@/libs/database';

const TAG = '[covers]';

export interface BookCoverSourceRow {
  source_id: number;
  source_type: string;
  config: string;
  is_primary: number;
  fs_cover_filename: string | null;
  inpx_folder: string | null;
  inpx_filename: string | null;
  cat_catalog_id: number | null;
  cat_cover_found: number | null;
  cat_cover_filename: string | null;
  flib_id: number | null;
  libgen_md5: string | null;
}

const TYPE_PRIORITY_SQL = `CASE s.type
  WHEN 'filesystem' THEN 0
  WHEN 'inpx'       THEN 1
  WHEN 'catalog_db' THEN 2
  WHEN 'flib'       THEN 3
  WHEN 'libgen'     THEN 4
  ELSE 9 END`;

export const coverSourceService = {
  getBookCoverPath(bookId: number): string | null {
    const db = getDb();
    const row = db.prepare(`SELECT cover_path FROM books WHERE id = ?`).get(bookId) as
      { cover_path: string | null } | undefined;
    return row?.cover_path ?? null;
  },

  getBookSources(bookId: number): BookCoverSourceRow[] {
    const db = getDb();
    return db.prepare(`
      SELECT
        s.id           AS source_id,
        s.type         AS source_type,
        s.config       AS config,
        (s.id = b.primary_source_id) AS is_primary,
        bsfs.cover_filename  AS fs_cover_filename,
        bsi.folder           AS inpx_folder,
        bsi.filename         AS inpx_filename,
        bsc.catalog_id       AS cat_catalog_id,
        bsc.cover_found      AS cat_cover_found,
        bsc.cover_filename   AS cat_cover_filename,
        bsf.flib_id          AS flib_id,
        bsl.libgen_md5       AS libgen_md5
      FROM books b
      JOIN book_files bf ON bf.book_id = b.id
      JOIN sources s ON s.id = bf.source_id
      LEFT JOIN book_source_filesystem bsfs ON bsfs.book_id = b.id AND bsfs.source_id = s.id
      LEFT JOIN book_source_inpx bsi       ON bsi.book_id  = b.id AND bsi.source_id  = s.id
      LEFT JOIN book_source_catalog bsc    ON bsc.book_id  = b.id AND bsc.source_id  = s.id
      LEFT JOIN book_source_flib bsf       ON bsf.book_id  = b.id AND bsf.source_id  = s.id
      LEFT JOIN book_source_libgen bsl     ON bsl.book_id  = b.id AND bsl.source_id  = s.id
      WHERE b.id = ?
      GROUP BY s.id
      ORDER BY is_primary DESC, ${TYPE_PRIORITY_SQL}
    `).all(bookId) as BookCoverSourceRow[];
  },

  updateCatalogCoverFound(bookId: number, sourceId: number, found: boolean): void {
    try {
      getDb().prepare(
        `UPDATE book_source_catalog SET cover_found = ? WHERE book_id = ? AND source_id = ?`
      ).run(found ? 1 : 0, bookId, sourceId);
    } catch (err) {
      console.error(`${TAG} updateCoverFound(${bookId}, ${sourceId}, ${found}) error:`, err);
    }
  },
};
