import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { getDb } from '@/libs/database';

type Params = { params: Promise<{ id: string }> };

export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const catId = parseInt(id, 10);
  if (isNaN(catId)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

  const db = getDb();
  // CASCADE в схеме удалит все дочерние категории и связи books_to_categories
  const result = db.prepare(`DELETE FROM categories WHERE id = ?`).run(catId);
  if (result.changes === 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  return NextResponse.json({ ok: true });
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const catId = parseInt(id, 10);
  if (isNaN(catId)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

  const { name, slug, description, sortOrder, parentId } = await req.json();
  const db = getDb();

  const fields: string[] = [];
  const vals: any[] = [];

  if (name !== undefined) { fields.push('name = ?'); vals.push(name); }
  if (slug !== undefined) { fields.push('slug = ?'); vals.push(slug); }
  if (description !== undefined) { fields.push('description = ?'); vals.push(description); }
  if (sortOrder !== undefined) { fields.push('sort_order = ?'); vals.push(sortOrder); }
  if (parentId !== undefined) { fields.push('parent_id = ?'); vals.push(parentId); }

  if (fields.length === 0) return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });

  vals.push(catId);
  db.prepare(`UPDATE categories SET ${fields.join(', ')} WHERE id = ?`).run(...vals);

  const updated = db.prepare(`SELECT * FROM categories WHERE id = ?`).get(catId) as any;
  return NextResponse.json({ category: updated });
}
