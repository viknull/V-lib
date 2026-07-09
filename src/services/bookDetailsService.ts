import { getDb } from '@/libs/database';

export interface BookDetails {
  files: any[];
  sources: any[];
  inpx: any[];
  flib: any[];
  libgen: any[];
  catalog: any[];
  raw: any;
}

export const bookDetailsService = {
  getDetails(bookId: number): BookDetails {
    const db = getDb();

    const files = db.prepare(`
      SELECT bf.*, s.name as source_name, s.type as source_type
      FROM book_files bf
      LEFT JOIN sources s ON s.id = bf.source_id
      WHERE bf.book_id = ?
      ORDER BY bf.is_primary DESC, bf.id
    `).all(bookId) as any[];

    const sourceIds = new Set<number>();
    for (const f of files) if (f.source_id) sourceIds.add(f.source_id);

    const inpx = db.prepare(
      'SELECT * FROM book_source_inpx WHERE book_id = ?'
    ).all(bookId) as any[];
    for (const r of inpx) if (r.source_id) sourceIds.add(r.source_id);

    const flib = db.prepare(
      'SELECT * FROM book_source_flib WHERE book_id = ?'
    ).all(bookId) as any[];
    for (const r of flib) if (r.source_id) sourceIds.add(r.source_id);

    const libgen = db.prepare(
      'SELECT * FROM book_source_libgen WHERE book_id = ?'
    ).all(bookId) as any[];
    for (const r of libgen) if (r.source_id) sourceIds.add(r.source_id);

    const catalog = db.prepare(
      'SELECT * FROM book_source_catalog WHERE book_id = ?'
    ).all(bookId) as any[];
    for (const r of catalog) if (r.source_id) sourceIds.add(r.source_id);

    const ids = [...sourceIds];
    const sources = ids.length > 0
      ? db.prepare(
          `SELECT id, type, name, status, total_books, last_sync_at, created_at
           FROM sources WHERE id IN (${ids.map(() => '?').join(',')})`
        ).all(...ids) as any[]
      : [];

    const raw = db.prepare(
      'SELECT id, data_quality, primary_source_id, created_at, updated_at, date_added, deleted_at FROM books WHERE id = ?'
    ).get(bookId) as any;

    return {
      files,
      sources,
      inpx,
      flib,
      libgen,
      catalog,
      raw,
    };
  },
};
