import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/libs/database';
import { requireAuth } from '@/libs/requireAuth';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id } = await params;
    const bookId = parseInt(id, 10);
    if (isNaN(bookId)) {
      return NextResponse.json({ error: 'Invalid book ID' }, { status: 400 });
    }

    const db = getDb();

    // Files
    const files = db.prepare(`
      SELECT bf.*, s.name as source_name, s.type as source_type
      FROM book_files bf
      LEFT JOIN sources s ON s.id = bf.source_id
      WHERE bf.book_id = ?
      ORDER BY bf.is_primary DESC, bf.id
    `).all(bookId) as any[];

    // Sources (all linked)
    const sourceIds = new Set<number>();
    for (const f of files) if (f.source_id) sourceIds.add(f.source_id);

    // INPX source links
    const inpx = db.prepare(
      'SELECT * FROM book_source_inpx WHERE book_id = ?'
    ).all(bookId) as any[];
    for (const r of inpx) if (r.source_id) sourceIds.add(r.source_id);

    // Flib source links
    const flib = db.prepare(
      'SELECT * FROM book_source_flib WHERE book_id = ?'
    ).all(bookId) as any[];
    for (const r of flib) if (r.source_id) sourceIds.add(r.source_id);

    // LibGen source links
    const libgen = db.prepare(
      'SELECT * FROM book_source_libgen WHERE book_id = ?'
    ).all(bookId) as any[];
    for (const r of libgen) if (r.source_id) sourceIds.add(r.source_id);

    // Catalog source links
    const catalog = db.prepare(
      'SELECT * FROM book_source_catalog WHERE book_id = ?'
    ).all(bookId) as any[];
    for (const r of catalog) if (r.source_id) sourceIds.add(r.source_id);

    // Fetch source details
    const sources = sourceIds.size > 0
      ? db.prepare(
          `SELECT id, type, name, status, total_books, last_sync_at, created_at
           FROM sources WHERE id IN (${[...sourceIds].join(',')})`
        ).all() as any[]
      : [];

    // Raw book row (for internal fields not exposed via mapBook)
    const rawBook = db.prepare(
      'SELECT id, data_quality, primary_source_id, created_at, updated_at, date_added, deleted_at FROM books WHERE id = ?'
    ).get(bookId) as any;

    return NextResponse.json({
      files,
      sources,
      inpx,
      flib,
      libgen,
      catalog,
      raw: rawBook,
    });
  } catch (error) {
    console.error('Book details API error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
