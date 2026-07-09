import { getDb } from '@/libs/database';
import type { Book } from '@/types';

export type BookExportFormat = 'json' | 'md';

export interface BookExportResult {
  body: string;
  contentType: string;
  filename: string;
}

export const bookExportService = {
  exportUserNotes(book: Book, userId: number, format: BookExportFormat): BookExportResult {
    const bookId = book.id!;
    const exportedAt = new Date().toISOString();
    const db = getDb();
    const annotations = db.prepare(`
      SELECT * FROM annotations
      WHERE user_id = ? AND book_id = ? AND deleted_at IS NULL
      ORDER BY created_at ASC
    `).all(userId, bookId) as any[];

    const bookmarks = db.prepare(`
      SELECT * FROM bookmarks
      WHERE user_id = ? AND book_id = ?
      ORDER BY created_at ASC
    `).all(userId, bookId) as any[];

    if (format === 'json') {
      return {
        body: JSON.stringify({
          book: { id: book.id, title: book.title, author: book.author },
          annotations,
          bookmarks,
          exportedAt,
        }, null, 2),
        contentType: 'application/json',
        filename: `${bookId}-export.json`,
      };
    }

    const lines: string[] = [
      `# ${book.title}`,
      book.author ? `**Author:** ${book.author}` : '',
      '',
      `**Exported:** ${exportedAt}`,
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
        if (ann.note) lines.push('', `${ann.note}`);
        lines.push(`*Location: \`${ann.location_cfi}\`*`, '');
      }
    }

    return {
      body: lines.join('\n'),
      contentType: 'text/markdown; charset=utf-8',
      filename: `${bookId}-export.md`,
    };
  },
};
