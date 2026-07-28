import { getDb } from '@/libs/database';
import { normalizeReviewText } from '@/utils/reviewText';

export interface BookDetails {
  files: any[];
  sources: any[];
  inpx: any[];
  inpxRecords: any[];
  externalRatings: any[];
  reviews: any[];
  compilations: any[];
  authorProfiles: any[];
  authorAssets: any[];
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

    const inpxRecords = db.prepare(`
      SELECT * FROM book_source_inpx_records
      WHERE book_id = ?
      ORDER BY source_id, folder, lib_id
    `).all(bookId) as any[];
    for (const row of inpxRecords) if (row.source_id) sourceIds.add(row.source_id);

    const externalRatings = db.prepare(`
      SELECT source_id, folder, filename, rating_sum, rating_count, rating
      FROM book_external_ratings
      WHERE book_id = ?
      ORDER BY rating_count DESC, source_id, folder, filename
    `).all(bookId) as any[];
    for (const row of externalRatings) if (row.source_id) sourceIds.add(row.source_id);

    const reviews = db.prepare(`
      SELECT id, source_id, reviewer, review_text, reviewed_at, rating
      FROM book_reviews
      WHERE book_id = ?
      ORDER BY reviewed_at DESC, id DESC
      LIMIT 100
    `).all(bookId).map((review: any) => ({
      ...review,
      review_text: normalizeReviewText(review.review_text),
    })) as any[];
    for (const row of reviews) if (row.source_id) sourceIds.add(row.source_id);

    const compilations = db.prepare(`
      SELECT DISTINCT c.id, c.source_id, c.folder, c.filename, c.covered,
        CASE WHEN c.output_book_id = ? THEN 'output' ELSE 'item' END AS relationship
      FROM inpx_compilations c
      LEFT JOIN inpx_compilation_items item ON item.compilation_id = c.id
      WHERE c.output_book_id = ? OR item.book_id = ?
      ORDER BY c.source_id, c.folder, c.filename
      LIMIT 100
    `).all(bookId, bookId, bookId) as any[];
    for (const row of compilations) if (row.source_id) sourceIds.add(row.source_id);

    const authorProfiles = db.prepare(`
      SELECT profile.source_id, profile.external_hash, profile.author_id,
        author.name AS author_name, profile.biography_html
      FROM book_authors link
      JOIN enum_authors author ON author.id = link.author_id
      JOIN inpx_author_profiles profile ON profile.author_id = author.id
      WHERE link.book_id = ?
      ORDER BY link.position, profile.source_id
    `).all(bookId) as any[];
    for (const row of authorProfiles) if (row.source_id) sourceIds.add(row.source_id);

    const authorAssets = db.prepare(`
      SELECT asset.source_id, asset.external_hash, asset.author_id,
        author.name AS author_name, asset.archive_path, asset.entry_name
      FROM book_authors link
      JOIN enum_authors author ON author.id = link.author_id
      JOIN inpx_author_assets asset ON asset.author_id = author.id
      WHERE link.book_id = ?
      ORDER BY link.position, asset.source_id, asset.entry_name
      LIMIT 100
    `).all(bookId) as any[];
    for (const row of authorAssets) if (row.source_id) sourceIds.add(row.source_id);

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
      `SELECT id, data_quality, primary_source_id, rating, rating_count,
        rating_source_id, rating_is_manual, rating_origin, rating_source_key,
        created_at, updated_at, date_added, deleted_at
       FROM books WHERE id = ?`
    ).get(bookId) as any;

    return {
      files,
      sources,
      inpx,
      inpxRecords,
      externalRatings,
      reviews,
      compilations,
      authorProfiles,
      authorAssets,
      flib,
      libgen,
      catalog,
      raw,
    };
  },
};
