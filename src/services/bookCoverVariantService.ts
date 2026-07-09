import { access } from 'fs/promises';
import { join } from 'path';
import { getDb } from '@/libs/database';

export interface CoverVariant {
  url: string;
  label: string;
}

export const bookCoverVariantService = {
  async listVariants(bookId: number): Promise<CoverVariant[]> {
    const db = getDb();
    const variants: CoverVariant[] = [];

    try {
      await access(join(process.cwd(), 'data', 'covers', `${bookId}.jpg`));
      variants.push({ url: `/api/covers/${bookId}?src=disk`, label: 'Обложка (кэш)' });
    } catch {
      // not on disk
    }

    try {
      const inpxRow = db.prepare(
        'SELECT 1 FROM book_source_inpx WHERE book_id = ? LIMIT 1'
      ).get(bookId);
      if (inpxRow) {
        variants.push({ url: `/api/covers/${bookId}?src=inpx`, label: 'INPX архив' });
      }
    } catch {
      // table may not exist
    }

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
    } catch {
      // ignore optional catalog detail table
    }

    return variants;
  },
};
