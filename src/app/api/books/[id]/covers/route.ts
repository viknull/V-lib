import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { getDb } from '@/libs/database';
import { access } from 'fs/promises';
import { join } from 'path';

interface CoverVariant {
  url: string;
  label: string;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id } = await params;
    const bookId = parseInt(id, 10);
    if (isNaN(bookId)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

    const db = getDb();
    const variants: CoverVariant[] = [];

    // 1. Disk-cached cover
    try {
      await access(join(process.cwd(), 'data', 'covers', `${bookId}.jpg`));
      variants.push({ url: `/api/covers/${bookId}?src=disk`, label: 'Обложка (кэш)' });
    } catch { /* not on disk */ }

    // 2. INPX archive cover
    try {
      const inpxRow = db.prepare(
        'SELECT 1 FROM book_source_inpx WHERE book_id = ? LIMIT 1'
      ).get(bookId);
      if (inpxRow) {
        variants.push({ url: `/api/covers/${bookId}?src=inpx`, label: 'INPX архив' });
      }
    } catch { /* table may not exist */ }

    // 3. CatalogDB sources (cover_found != 0 means confirmed present or unchecked)
    try {
      const rows = db.prepare(
        `SELECT bsc.source_id, s.name
         FROM book_source_catalog bsc
         JOIN sources s ON s.id = bsc.source_id
         WHERE bsc.book_id = ? AND bsc.cover_found IS NOT 0
         ORDER BY bsc.cover_found DESC`
      ).all(bookId) as { source_id: number; name: string }[];

      for (const row of rows) {
        variants.push({
          url: `/api/covers/${bookId}?src=catalog&sid=${row.source_id}`,
          label: row.name,
        });
      }
    } catch { /* ignore */ }

    return NextResponse.json({ variants });
  } catch (error) {
    console.error('[covers-list] error:', error);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
