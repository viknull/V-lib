import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { getDb } from '@/libs/database';

export interface Category {
  id: number;
  libraryId: number;
  parentId: number | null;
  name: string;
  slug: string;
  description: string | null;
  sortOrder: number;
  children?: Category[];
}

function mapCategory(row: any): Category {
  return {
    id: row.id,
    libraryId: row.library_id,
    parentId: row.parent_id ?? null,
    name: row.name,
    slug: row.slug,
    description: row.description ?? null,
    sortOrder: row.sort_order,
  };
}

/** Превращает плоский массив в дерево */
function buildTree(items: Category[]): Category[] {
  const map = new Map<number, Category>();
  const roots: Category[] = [];

  for (const item of items) {
    map.set(item.id, { ...item, children: [] });
  }
  for (const item of map.values()) {
    if (item.parentId == null) {
      roots.push(item);
    } else {
      const parent = map.get(item.parentId);
      if (parent) {
        parent.children = parent.children ?? [];
        parent.children.push(item);
      }
    }
  }
  return roots;
}

// GET /api/categories?libraryId=1&tree=true
export async function GET(req: NextRequest) {
  const authResult = await requireAuth(req);
  if (authResult instanceof NextResponse) return authResult;

  const { searchParams } = new URL(req.url);
  const libraryId = searchParams.get('libraryId');
  const asTree = searchParams.get('tree') !== 'false';

  if (!libraryId) {
    return NextResponse.json({ error: 'libraryId required' }, { status: 400 });
  }

  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM categories WHERE library_id = ? ORDER BY sort_order ASC, name ASC`)
    .all(Number(libraryId)) as any[];

  const categories = rows.map(mapCategory);
  return NextResponse.json({
    categories: asTree ? buildTree(categories) : categories,
  });
}

// POST /api/categories — создать категорию
export async function POST(req: NextRequest) {
  const authResult = await requireAuth(req);
  if (authResult instanceof NextResponse) return authResult;

  const { libraryId, parentId, name, slug, description, sortOrder } = await req.json();
  if (!libraryId || !name || !slug) {
    return NextResponse.json({ error: 'libraryId, name and slug are required' }, { status: 400 });
  }

  const db = getDb();
  try {
    const result = db.prepare(`
      INSERT INTO categories (library_id, parent_id, name, slug, description, sort_order)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(libraryId, parentId ?? null, name, slug, description ?? null, sortOrder ?? 0);

    const created = db.prepare(`SELECT * FROM categories WHERE id = ?`).get(result.lastInsertRowid) as any;
    return NextResponse.json({ category: mapCategory(created) }, { status: 201 });
  } catch (e: any) {
    if (e?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return NextResponse.json({ error: 'Slug already exists in this library' }, { status: 409 });
    }
    throw e;
  }
}
