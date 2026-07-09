import { getDb } from '@/libs/database';
import type { Library } from '@/types/library';

interface LibraryRow {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  icon: string | null;
  sort_order: number;
  created_at: number;
}

export interface CreateLibraryInput {
  name: string;
  slug: string;
  description?: string | null;
  icon?: string | null;
  sortOrder?: number;
}

export interface UpdateLibraryInput {
  name?: string;
  slug?: string;
  description?: string | null;
  icon?: string | null;
  sortOrder?: number;
}

export function mapLibrary(row: LibraryRow): Library {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    icon: row.icon,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
  };
}

function trimRequired(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function assertRequiredText(value: unknown, field: string): string {
  const text = trimRequired(value);
  if (!text) throw new Error(`${field} is required`);
  return text;
}

export const libraryService = {
  findAll(): Library[] {
    const db = getDb();
    return (db.prepare(`
      SELECT * FROM libraries ORDER BY sort_order ASC, id ASC
    `).all() as LibraryRow[]).map(mapLibrary);
  },

  findBySlug(slug: string): Library | undefined {
    const db = getDb();
    const row = db.prepare(`
      SELECT * FROM libraries WHERE slug = ? LIMIT 1
    `).get(slug) as LibraryRow | undefined;
    return row ? mapLibrary(row) : undefined;
  },

  findById(id: number): Library | undefined {
    const db = getDb();
    const row = db.prepare(`
      SELECT * FROM libraries WHERE id = ? LIMIT 1
    `).get(id) as LibraryRow | undefined;
    return row ? mapLibrary(row) : undefined;
  },

  findFirst(): Library | undefined {
    const db = getDb();
    const row = db.prepare(`
      SELECT * FROM libraries ORDER BY sort_order ASC, id ASC LIMIT 1
    `).get() as LibraryRow | undefined;
    return row ? mapLibrary(row) : undefined;
  },

  create(input: CreateLibraryInput): Library {
    const name = trimRequired(input.name);
    const slug = trimRequired(input.slug);
    if (!name || !slug) {
      throw new Error('name and slug are required');
    }

    const db = getDb();
    const result = db.prepare(`
      INSERT INTO libraries (name, slug, description, icon, sort_order, created_at)
      VALUES (?, ?, ?, ?, ?, unixepoch())
    `).run(
      name,
      slug,
      input.description ?? null,
      input.icon ?? null,
      input.sortOrder ?? 0,
    );

    return this.findById(result.lastInsertRowid as number)!;
  },

  updateBySlug(slug: string, updates: UpdateLibraryInput): Library | null {
    const existing = this.findBySlug(slug);
    if (!existing) return null;

    const fields: string[] = [];
    const values: unknown[] = [];

    if (updates.name !== undefined) { fields.push('name = ?'); values.push(assertRequiredText(updates.name, 'name')); }
    if (updates.slug !== undefined) { fields.push('slug = ?'); values.push(assertRequiredText(updates.slug, 'slug')); }
    if (updates.description !== undefined) { fields.push('description = ?'); values.push(updates.description); }
    if (updates.icon !== undefined) { fields.push('icon = ?'); values.push(updates.icon); }
    if (updates.sortOrder !== undefined) { fields.push('sort_order = ?'); values.push(updates.sortOrder); }

    if (fields.length === 0) return existing;

    values.push(existing.id);
    const db = getDb();
    db.prepare(`UPDATE libraries SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    return this.findById(existing.id) ?? null;
  },

  deleteBySlug(slug: string): boolean {
    const db = getDb();
    return db.prepare(`DELETE FROM libraries WHERE slug = ?`).run(slug).changes > 0;
  },
};
