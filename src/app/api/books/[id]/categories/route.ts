import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { bookService } from '@/services/bookService';
import { getDb } from '@/libs/database';

type Params = { params: Promise<{ id: string }> };

// GET /api/books/[id]/categories — категории книги
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const book = bookService.findByIdOrMd5(id);
  if (!book) return NextResponse.json({ error: 'Book not found' }, { status: 404 });
  const bookId = book.id!;

  const db = getDb();
  const rows = db
    .prepare(`SELECT category_id FROM books_to_categories WHERE book_id = ?`)
    .all(bookId) as { category_id: number }[];

  return NextResponse.json({ categoryIds: rows.map((r) => r.category_id) });
}

// PUT /api/books/[id]/categories — заменить набор категорий книги
export async function PUT(req: NextRequest, { params }: Params) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const book = bookService.findByIdOrMd5(id);
  if (!book) return NextResponse.json({ error: 'Book not found' }, { status: 404 });
  const bookId = book.id!;

  const { categoryIds } = await req.json() as { categoryIds: number[] };
  if (!Array.isArray(categoryIds)) {
    return NextResponse.json({ error: 'categoryIds must be an array' }, { status: 400 });
  }

  const db = getDb();

  // Транзакция: удалить все старые → вставить новые
  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM books_to_categories WHERE book_id = ?`).run(bookId);
    for (const catId of categoryIds) {
      db.prepare(`INSERT OR IGNORE INTO books_to_categories (book_id, category_id) VALUES (?, ?)`)
        .run(bookId, catId);
    }
  });
  tx();

  return NextResponse.json({ ok: true, categoryIds });
}
