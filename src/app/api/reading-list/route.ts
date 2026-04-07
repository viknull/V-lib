import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/libs/database';
import { requireAuth } from '@/libs/requireAuth';
import { RELATION_SUBQUERIES } from '@/services/bookService';
import { ReadingListStatus } from '@/types';

// GET /api/reading-list?status=reading&q=...&sortBy=...&page=1&limit=50
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') as ReadingListStatus | null;
    const q = searchParams.get('q') ?? '';
    const sortBy = searchParams.get('sortBy') ?? 'updated';
    const page = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10));
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get('limit') ?? '50', 10)));
    const offset = (page - 1) * limit;

    const db = getDb();

    const conditions: string[] = ['rl.user_id = ?'];
    const args: unknown[] = [auth.userId];

    if (status) {
      conditions.push('rl.status = ?');
      args.push(status);
    }

    if (q) {
      conditions.push("(b.title LIKE ? OR b.author LIKE ?)");
      const like = `%${q}%`;
      args.push(like, like);
    }

    const where = conditions.join(' AND ');

    const orderMap: Record<string, string> = {
      updated:     'rl.updated_at DESC',
      updated_asc: 'rl.updated_at ASC',
      added:       'rl.created_at DESC',
      added_asc:   'rl.created_at ASC',
      title:       'b.title ASC',
      title_desc:  'b.title DESC',
      year:        'b.year DESC',
      year_asc:    'b.year ASC',
    };
    const order = orderMap[sortBy] ?? 'rl.updated_at DESC';

    const countRow = db.prepare(`
      SELECT COUNT(*) as cnt
      FROM user_reading_list rl
      JOIN books b ON b.id = rl.book_id AND b.deleted_at IS NULL
      WHERE ${where}
    `).get(...args) as { cnt: number };

    const rows = db.prepare(`
      SELECT b.* ${RELATION_SUBQUERIES}
        , rl.status AS rl_status, rl.created_at AS rl_created_at, rl.updated_at AS rl_updated_at
        , rp.fraction AS rp_fraction, rp.section_index AS rp_section_index,
          rp.last_read_at AS rp_last_read_at, rp.is_completed AS rp_is_completed
      FROM user_reading_list rl
      JOIN books b ON b.id = rl.book_id AND b.deleted_at IS NULL
      LEFT JOIN reading_progress rp ON rp.user_id = rl.user_id AND rp.book_id = rl.book_id
      WHERE ${where}
      ORDER BY ${order}
      LIMIT ? OFFSET ?
    `).all(...args, limit, offset) as any[];

    // Import mapBook logic inline (avoid circular dep with bookService)
    const books = rows.map((row: any) => {
      let seriesList: { name: string; index?: number; position: number }[] | undefined;
      if (row._series_json) {
        try { seriesList = JSON.parse(row._series_json); } catch { seriesList = undefined; }
      }
      const primarySeries = seriesList?.[0];
      let formats: string[] | undefined;
      let primaryFilePath: string | undefined;
      let primaryFormat: string | undefined;
      let totalFileSize: number | undefined;
      if (row._files_json) {
        try {
          const f = JSON.parse(row._files_json);
          formats = f.formats ? f.formats.split('|||') : undefined;
          primaryFilePath = f.pp ?? undefined;
          primaryFormat = f.pf ? f.pf.toUpperCase() : undefined;
          totalFileSize = f.sz ?? undefined;
        } catch {}
      }
      return {
        id: row.id,
        title: row.title,
        author: row.author,
        authors: row._authors ? row._authors.split('|||') : undefined,
        year: row.year ?? undefined,
        description: row.description,
        language: row._language_code ?? undefined,
        publisher: row._publisher_name ?? undefined,
        series: primarySeries?.name,
        seriesIndex: primarySeries?.index,
        seriesList,
        pages: row.pages ?? undefined,
        rating: row.rating ?? undefined,
        coverPath: row.cover_path,
        genres: row._genres ? row._genres.split('|||') : undefined,
        tags: row._tags ? row._tags.split('|||') : undefined,
        formats,
        primaryFilePath,
        primaryFormat,
        totalFileSize,
        dateAdded: row.date_added,
        createdAt: row.created_at,
        // Reading list data
        readingListStatus: row.rl_status as ReadingListStatus,
        readingListCreatedAt: row.rl_created_at,
        readingListUpdatedAt: row.rl_updated_at,
        // Reading progress data
        readingProgress: row.rp_fraction != null ? {
          fraction: row.rp_fraction,
          sectionIndex: row.rp_section_index,
          lastReadAt: row.rp_last_read_at,
          isCompleted: Boolean(row.rp_is_completed),
        } : null,
      };
    });

    return NextResponse.json({ books, total: countRow.cnt });
  } catch (error) {
    console.error('reading-list GET error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// POST /api/reading-list  { bookId, status }
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { bookId, status } = await request.json() as { bookId: number; status: ReadingListStatus };

    const validStatuses: ReadingListStatus[] = ['reading', 'want_to_read', 'read', 'not_interested'];
    if (!bookId || !validStatuses.includes(status)) {
      return NextResponse.json({ error: 'Invalid bookId or status' }, { status: 400 });
    }

    const db = getDb();

    // Verify book exists
    const book = db.prepare('SELECT id FROM books WHERE id = ? AND deleted_at IS NULL').get(bookId);
    if (!book) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    db.prepare(`
      INSERT INTO user_reading_list (user_id, book_id, status, updated_at)
      VALUES (?, ?, ?, unixepoch())
      ON CONFLICT(user_id, book_id) DO UPDATE SET status = excluded.status, updated_at = unixepoch()
    `).run(auth.userId, bookId, status);

    return NextResponse.json({ success: true, status });
  } catch (error) {
    console.error('reading-list POST error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
