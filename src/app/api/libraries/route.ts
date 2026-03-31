import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { getDb } from '@/libs/database';

export interface Library {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  icon: string | null;
  sortOrder: number;
  createdAt: number;
}

function mapLibrary(row: any): Library {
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

export async function GET(req: NextRequest) {
  const authResult = await requireAuth(req);
  if (authResult instanceof NextResponse) return authResult;

  const db = getDb();
  const rows = db.prepare(`SELECT * FROM libraries ORDER BY sort_order ASC, id ASC`).all();
  return NextResponse.json({ libraries: rows.map(mapLibrary) });
}

export async function POST(req: NextRequest) {
  const authResult = await requireAuth(req);
  if (authResult instanceof NextResponse) return authResult;

  const { name, slug, description, icon, sortOrder } = await req.json();
  if (!name || !slug) {
    return NextResponse.json({ error: 'name and slug are required' }, { status: 400 });
  }

  const db = getDb();
  try {
    const result = db.prepare(`
      INSERT INTO libraries (name, slug, description, icon, sort_order, created_at)
      VALUES (?, ?, ?, ?, ?, unixepoch())
    `).run(name, slug, description ?? null, icon ?? null, sortOrder ?? 0);

    const created = db.prepare(`SELECT * FROM libraries WHERE id = ?`).get(result.lastInsertRowid) as any;
    return NextResponse.json({ library: mapLibrary(created) }, { status: 201 });
  } catch (e: any) {
    if (e?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return NextResponse.json({ error: 'Slug already exists' }, { status: 409 });
    }
    throw e;
  }
}
