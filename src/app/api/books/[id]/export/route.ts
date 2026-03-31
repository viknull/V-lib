import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/libs/database';
import { bookService } from '@/services/bookService';
import { requireAuth } from '@/libs/requireAuth';

// GET /api/books/:id/export?format=json|md
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id } = await params;
    const book = bookService.findByIdOrMd5(id);
    if (!book) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }
    const bookId = book.id!;

    const format = new URL(request.url).searchParams.get('format') || 'json';
    if (format !== 'json' && format !== 'md') {
      return NextResponse.json({ error: 'format must be json or md' }, { status: 400 });
    }

    const db = getDb();
    const annotations = db.prepare(`
      SELECT * FROM annotations
      WHERE user_id = ? AND book_id = ? AND deleted_at IS NULL
      ORDER BY created_at ASC
    `).all(auth.userId, bookId) as any[];

    const bookmarks = db.prepare(`
      SELECT * FROM bookmarks
      WHERE user_id = ? AND book_id = ?
      ORDER BY created_at ASC
    `).all(auth.userId, bookId) as any[];

    if (format === 'json') {
      const payload = {
        book: { id: book.id, title: book.title, author: book.author },
        annotations,
        bookmarks,
        exportedAt: new Date().toISOString(),
      };
      return new NextResponse(JSON.stringify(payload, null, 2), {
        headers: {
          'Content-Type': 'application/json',
          'Content-Disposition': `attachment; filename="${book.id}-export.json"`,
        },
      });
    }

    // Markdown export
    const lines: string[] = [
      `# ${book.title}`,
      book.author ? `**Author:** ${book.author}` : '',
      '',
      `**Exported:** ${new Date().toISOString()}`,
      '',
    ];

    if (bookmarks.length > 0) {
      lines.push('## Bookmarks', '');
      for (const bm of bookmarks) {
        lines.push(`- **${bm.label || 'Bookmark'}** — \`${bm.location_cfi}\``);
      }
      lines.push('');
    }

    if (annotations.length > 0) {
      lines.push('## Annotations', '');
      for (const ann of annotations) {
        lines.push(`### ${ann.type === 'highlight' ? 'Highlight' : 'Note'}`);
        if (ann.text) lines.push(`> ${ann.text}`);
        if (ann.note) lines.push(``, `${ann.note}`);
        lines.push(`*Location: \`${ann.location_cfi}\`*`, '');
      }
    }

    return new NextResponse(lines.join('\n'), {
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename="${book.id}-export.md"`,
      },
    });
  } catch (error) {
    console.error('Export error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
