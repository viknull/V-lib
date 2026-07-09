import { getDb } from '@/libs/database';
import type { Annotation, Bookmark, BookNoteType, HighlightColor, HighlightStyle } from '@/types';

interface BookmarkRow {
  id: number;
  user_id: number;
  book_id: number;
  label: string | null;
  location_cfi: string;
  section_id: number | null;
  created_at: number;
}

interface AnnotationRow {
  id: number;
  user_id: number;
  book_id: number;
  type: BookNoteType;
  location_cfi: string;
  section_id: number | null;
  text: string | null;
  note: string | null;
  style: HighlightStyle | null;
  color: HighlightColor | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

export interface CreateBookmarkInput {
  userId: number;
  bookId: number;
  locationCfi: string;
  sectionId?: number | null;
  label?: string | null;
}

export interface CreateAnnotationInput {
  userId: number;
  bookId: number;
  type: BookNoteType;
  locationCfi: string;
  sectionId?: number | null;
  text?: string | null;
  note?: string | null;
  style?: HighlightStyle | null;
  color?: HighlightColor | null;
}

export interface UpdateAnnotationInput {
  note?: string | null;
  style?: HighlightStyle | null;
  color?: HighlightColor | null;
}

export class BookNoteValidationError extends Error {}

function assertText(value: unknown, field: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new BookNoteValidationError(`${field} is required`);
  return text;
}

function mapBookmark(row: BookmarkRow): Bookmark {
  return {
    id: row.id,
    userId: row.user_id,
    bookId: row.book_id,
    label: row.label ?? undefined,
    locationCfi: row.location_cfi,
    sectionId: row.section_id ?? undefined,
    createdAt: String(row.created_at),
  };
}

function mapAnnotation(row: AnnotationRow): Annotation {
  return {
    id: row.id,
    userId: row.user_id,
    bookId: row.book_id,
    type: row.type,
    locationCfi: row.location_cfi,
    sectionId: row.section_id ?? undefined,
    text: row.text ?? undefined,
    note: row.note ?? undefined,
    style: row.style ?? undefined,
    color: row.color ?? undefined,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    deletedAt: row.deleted_at,
  };
}

export const bookNoteService = {
  listBookmarks(userId: number, bookId: number): Bookmark[] {
    const db = getDb();
    return (db.prepare(`
      SELECT * FROM bookmarks
      WHERE user_id = ? AND book_id = ?
      ORDER BY created_at ASC, id ASC
    `).all(userId, bookId) as BookmarkRow[]).map(mapBookmark);
  },

  createBookmark(input: CreateBookmarkInput): Bookmark {
    const locationCfi = assertText(input.locationCfi, 'locationCfi');
    const db = getDb();
    const result = db.prepare(`
      INSERT INTO bookmarks (user_id, book_id, location_cfi, section_id, label, created_at)
      VALUES (?, ?, ?, ?, ?, unixepoch())
    `).run(
      input.userId,
      input.bookId,
      locationCfi,
      input.sectionId ?? null,
      input.label ?? null,
    );

    return this.getBookmark(input.userId, input.bookId, result.lastInsertRowid as number)!;
  },

  getBookmark(userId: number, bookId: number, bookmarkId: number): Bookmark | undefined {
    const db = getDb();
    const row = db.prepare(`
      SELECT * FROM bookmarks
      WHERE id = ? AND user_id = ? AND book_id = ?
      LIMIT 1
    `).get(bookmarkId, userId, bookId) as BookmarkRow | undefined;
    return row ? mapBookmark(row) : undefined;
  },

  deleteBookmark(userId: number, bookId: number, bookmarkId: number): boolean {
    const db = getDb();
    return db.prepare(`
      DELETE FROM bookmarks
      WHERE id = ? AND user_id = ? AND book_id = ?
    `).run(bookmarkId, userId, bookId).changes > 0;
  },

  listAnnotations(userId: number, bookId: number): Annotation[] {
    const db = getDb();
    return (db.prepare(`
      SELECT * FROM annotations
      WHERE user_id = ? AND book_id = ? AND deleted_at IS NULL
      ORDER BY created_at ASC, id ASC
    `).all(userId, bookId) as AnnotationRow[]).map(mapAnnotation);
  },

  createAnnotation(input: CreateAnnotationInput): Annotation {
    const type = assertText(input.type, 'type') as BookNoteType;
    const locationCfi = assertText(input.locationCfi, 'locationCfi');
    const db = getDb();
    const result = db.prepare(`
      INSERT INTO annotations (user_id, book_id, type, location_cfi, section_id, text, note, style, color, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, unixepoch(), unixepoch())
    `).run(
      input.userId,
      input.bookId,
      type,
      locationCfi,
      input.sectionId ?? null,
      input.text ?? null,
      input.note ?? null,
      input.style ?? null,
      input.color ?? null,
    );

    return this.getAnnotation(input.userId, input.bookId, result.lastInsertRowid as number)!;
  },

  getAnnotation(userId: number, bookId: number, annotationId: number): Annotation | undefined {
    const db = getDb();
    const row = db.prepare(`
      SELECT * FROM annotations
      WHERE id = ? AND user_id = ? AND book_id = ? AND deleted_at IS NULL
      LIMIT 1
    `).get(annotationId, userId, bookId) as AnnotationRow | undefined;
    return row ? mapAnnotation(row) : undefined;
  },

  updateAnnotation(userId: number, bookId: number, annotationId: number, updates: UpdateAnnotationInput): boolean {
    const fields: string[] = [];
    const values: unknown[] = [];

    if ('note' in updates) { fields.push('note = ?'); values.push(updates.note ?? null); }
    if ('style' in updates) { fields.push('style = ?'); values.push(updates.style ?? null); }
    if ('color' in updates) { fields.push('color = ?'); values.push(updates.color ?? null); }
    if (fields.length === 0) return true;

    values.push(annotationId, userId, bookId);
    const db = getDb();
    return db.prepare(`
      UPDATE annotations
      SET ${fields.join(', ')}, updated_at = unixepoch()
      WHERE id = ? AND user_id = ? AND book_id = ? AND deleted_at IS NULL
    `).run(...values).changes > 0;
  },

  deleteAnnotation(userId: number, bookId: number, annotationId: number): boolean {
    const db = getDb();
    return db.prepare(`
      UPDATE annotations
      SET deleted_at = unixepoch()
      WHERE id = ? AND user_id = ? AND book_id = ? AND deleted_at IS NULL
    `).run(annotationId, userId, bookId).changes > 0;
  },
};
