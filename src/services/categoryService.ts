import { getDb } from '@/libs/database';
import type { Category } from '@/types/library';

interface CategoryRow {
  id: number;
  library_id: number;
  parent_id: number | null;
  name: string;
  slug: string;
  description: string | null;
  sort_order: number;
  auto_rule: string | null;
}

export interface CreateCategoryInput {
  libraryId: number;
  parentId?: number | null;
  name: string;
  slug: string;
  description?: string | null;
  sortOrder?: number;
}

export interface UpdateCategoryInput {
  parentId?: number | null;
  name?: string;
  slug?: string;
  description?: string | null;
  sortOrder?: number;
}

export class CategoryValidationError extends Error {}

export function mapCategory(row: CategoryRow): Category {
  return {
    id: row.id,
    libraryId: row.library_id,
    parentId: row.parent_id ?? null,
    name: row.name,
    slug: row.slug,
    description: row.description ?? null,
    sortOrder: row.sort_order,
    autoRule: row.auto_rule ?? null,
  };
}

export function buildCategoryTree(items: Category[]): Category[] {
  const map = new Map<number, Category>();
  const roots: Category[] = [];

  for (const item of items) {
    map.set(item.id, { ...item, children: [] });
  }

  for (const item of map.values()) {
    if (item.parentId == null) {
      roots.push(item);
      continue;
    }

    const parent = map.get(item.parentId);
    if (parent) {
      parent.children = parent.children ?? [];
      parent.children.push(item);
    }
  }

  return roots;
}

function trimRequired(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function assertRequiredText(value: unknown, field: string): string {
  const text = trimRequired(value);
  if (!text) throw new CategoryValidationError(`${field} is required`);
  return text;
}

function assertValidParent(db: any, categoryId: number | null, libraryId: number, parentId: number | null): void {
  if (parentId == null) return;
  if (categoryId != null && parentId === categoryId) {
    throw new CategoryValidationError('Category cannot be its own parent');
  }

  const parent = db.prepare(`
    SELECT id, library_id FROM categories WHERE id = ? LIMIT 1
  `).get(parentId) as { id: number; library_id: number } | undefined;

  if (!parent) {
    throw new CategoryValidationError('Parent category not found');
  }
  if (parent.library_id !== libraryId) {
    throw new CategoryValidationError('Parent category belongs to another library');
  }

  if (categoryId == null) return;

  const cycle = db.prepare(`
    WITH RECURSIVE descendants(id) AS (
      SELECT id FROM categories WHERE parent_id = ?
      UNION ALL
      SELECT c.id FROM categories c
      JOIN descendants d ON c.parent_id = d.id
    )
    SELECT 1 FROM descendants WHERE id = ? LIMIT 1
  `).get(categoryId, parentId);

  if (cycle) {
    throw new CategoryValidationError('Category cannot be moved under its descendant');
  }
}

export const categoryService = {
  findById(id: number): Category | undefined {
    const db = getDb();
    const row = db.prepare(`
      SELECT * FROM categories WHERE id = ? LIMIT 1
    `).get(id) as CategoryRow | undefined;
    return row ? mapCategory(row) : undefined;
  },

  findByLibrary(libraryId: number, tree = true): Category[] {
    const db = getDb();
    const categories = (db.prepare(`
      SELECT * FROM categories WHERE library_id = ? ORDER BY sort_order ASC, name ASC
    `).all(libraryId) as CategoryRow[]).map(mapCategory);
    return tree ? buildCategoryTree(categories) : categories;
  },

  create(input: CreateCategoryInput): Category {
    const libraryId = Number(input.libraryId);
    const parentId = input.parentId == null ? null : Number(input.parentId);
    const name = trimRequired(input.name);
    const slug = trimRequired(input.slug);

    if (!Number.isFinite(libraryId) || libraryId <= 0 || !name || !slug) {
      throw new CategoryValidationError('libraryId, name and slug are required');
    }

    const db = getDb();
    assertValidParent(db, null, libraryId, parentId);

    const result = db.prepare(`
      INSERT INTO categories (library_id, parent_id, name, slug, description, sort_order)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      libraryId,
      parentId,
      name,
      slug,
      input.description ?? null,
      input.sortOrder ?? 0,
    );

    return this.findById(result.lastInsertRowid as number)!;
  },

  update(id: number, updates: UpdateCategoryInput): Category | null {
    const existing = this.findById(id);
    if (!existing) return null;

    const fields: string[] = [];
    const values: unknown[] = [];
    const db = getDb();

    if (updates.parentId !== undefined) {
      const parentId = updates.parentId == null ? null : Number(updates.parentId);
      assertValidParent(db, existing.id, existing.libraryId, parentId);
      fields.push('parent_id = ?');
      values.push(parentId);
    }
    if (updates.name !== undefined) { fields.push('name = ?'); values.push(assertRequiredText(updates.name, 'name')); }
    if (updates.slug !== undefined) { fields.push('slug = ?'); values.push(assertRequiredText(updates.slug, 'slug')); }
    if (updates.description !== undefined) { fields.push('description = ?'); values.push(updates.description); }
    if (updates.sortOrder !== undefined) { fields.push('sort_order = ?'); values.push(updates.sortOrder); }

    if (fields.length === 0) return existing;

    values.push(existing.id);
    db.prepare(`UPDATE categories SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    return this.findById(existing.id) ?? null;
  },

  delete(id: number): boolean {
    const db = getDb();
    return db.prepare(`DELETE FROM categories WHERE id = ?`).run(id).changes > 0;
  },
};
