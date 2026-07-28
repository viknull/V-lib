import { getDb } from '@/libs/database';
import { getDataDir } from '@/utils/fileUtils';
import { BookMaterial, MaterialType } from '@/types';
import { join, resolve, sep } from 'path';
import { unlink, rm } from 'fs/promises';

interface MaterialRow {
  id: number;
  book_id: number;
  user_id: number | null;
  type: MaterialType;
  title: string;
  description: string | null;
  file_path: string | null;
  file_size: number | null;
  mime_type: string | null;
  original_filename: string | null;
  url: string | null;
  section_index: number | null;
  page_number: number | null;
  progress_percent: number | null;
  location_cfi: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

function mapRow(row: MaterialRow): BookMaterial {
  return {
    id: row.id,
    bookId: row.book_id,
    userId: row.user_id,
    type: row.type,
    title: row.title,
    description: row.description ?? undefined,
    filePath: row.file_path ?? undefined,
    fileSize: row.file_size ?? undefined,
    mimeType: row.mime_type ?? undefined,
    originalFilename: row.original_filename ?? undefined,
    url: row.url ?? undefined,
    sectionIndex: row.section_index,
    pageNumber: row.page_number,
    progressPercent: row.progress_percent,
    locationCfi: row.location_cfi,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const materialService = {
  getByBookId(bookId: number): BookMaterial[] {
    const db = getDb();
    const rows = db.prepare(
      `SELECT * FROM book_materials WHERE book_id = ? ORDER BY sort_order ASC, id ASC`
    ).all(bookId) as MaterialRow[];
    return rows.map(mapRow);
  },

  getById(id: number): BookMaterial | null {
    const db = getDb();
    const row = db.prepare(`SELECT * FROM book_materials WHERE id = ?`).get(id) as MaterialRow | undefined;
    return row ? mapRow(row) : null;
  },

  create(data: {
    bookId: number;
    userId?: number | null;
    type: MaterialType;
    title: string;
    description?: string;
    url?: string;
    sectionIndex?: number | null;
    pageNumber?: number | null;
    progressPercent?: number | null;
    locationCfi?: string | null;
    sortOrder?: number;
  }): BookMaterial {
    const db = getDb();
    const result = db.prepare(`
      INSERT INTO book_materials
        (book_id, user_id, type, title, description, url,
         section_index, page_number, progress_percent, location_cfi, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.bookId,
      data.userId ?? null,
      data.type,
      data.title,
      data.description ?? null,
      data.url ?? null,
      data.sectionIndex ?? null,
      data.pageNumber ?? null,
      data.progressPercent ?? null,
      data.locationCfi ?? null,
      data.sortOrder ?? 0,
    );
    return this.getById(result.lastInsertRowid as number)!;
  },

  update(id: number, data: Partial<{
    title: string;
    description: string | null;
    url: string | null;
    filePath: string | null;
    fileSize: number | null;
    mimeType: string | null;
    originalFilename: string | null;
    sectionIndex: number | null;
    pageNumber: number | null;
    progressPercent: number | null;
    locationCfi: string | null;
    sortOrder: number;
  }>): BookMaterial | null {
    const db = getDb();
    const fields: string[] = [];
    const values: unknown[] = [];

    const colMap: Record<string, string> = {
      title: 'title',
      description: 'description',
      url: 'url',
      filePath: 'file_path',
      fileSize: 'file_size',
      mimeType: 'mime_type',
      originalFilename: 'original_filename',
      sectionIndex: 'section_index',
      pageNumber: 'page_number',
      progressPercent: 'progress_percent',
      locationCfi: 'location_cfi',
      sortOrder: 'sort_order',
    };

    for (const [key, col] of Object.entries(colMap)) {
      if (key in data) {
        fields.push(`${col} = ?`);
        values.push((data as Record<string, unknown>)[key] ?? null);
      }
    }

    if (fields.length === 0) return this.getById(id);

    fields.push(`updated_at = CURRENT_TIMESTAMP`);
    values.push(id);

    db.prepare(`UPDATE book_materials SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    return this.getById(id);
  },

  async delete(id: number): Promise<boolean> {
    const db = getDb();
    const row = this.getById(id);
    if (!row) return false;

    db.prepare(`DELETE FROM book_materials WHERE id = ?`).run(id);

    if (row.filePath) {
      // Path traversal guard
      const dataDir = resolve(/*turbopackIgnore: true*/ getDataDir());
      const resolved = resolve(row.filePath);
      if (resolved.startsWith(dataDir + sep) || resolved.startsWith(dataDir + '/')) {
        await unlink(row.filePath).catch(() => {});
      }
    }
    return true;
  },

  async deleteByBookId(bookId: number): Promise<void> {
    const db = getDb();
    db.prepare(`DELETE FROM book_materials WHERE book_id = ?`).run(bookId);

    const dir = join(/*turbopackIgnore: true*/ getDataDir(), 'materials', String(bookId));
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  },

  reorder(bookId: number, ids: number[]): void {
    const db = getDb();
    const update = db.prepare(`UPDATE book_materials SET sort_order = ? WHERE id = ? AND book_id = ?`);
    const tx = db.transaction(() => {
      ids.forEach((id, i) => update.run(i, id, bookId));
    });
    tx();
  },
};
