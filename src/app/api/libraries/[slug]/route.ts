import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { getDb } from '@/libs/database';

type Params = { params: Promise<{ slug: string }> };

function mapLib(row: any) {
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

export async function GET(req: NextRequest, { params }: Params) {
  const authResult = await requireAuth(req);
  if (authResult instanceof NextResponse) return authResult;

  const { slug } = await params;
  const db = getDb();
  const row = db.prepare(`SELECT * FROM libraries WHERE slug = ?`).get(slug) as any;
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  return NextResponse.json({ library: mapLib(row) });
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const authResult = await requireAuth(req);
  if (authResult instanceof NextResponse) return authResult;

  const { slug } = await params;
  const db = getDb();
  const existing = db.prepare(`SELECT * FROM libraries WHERE slug = ?`).get(slug) as any;
  if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = await req.json();
  const fields: string[] = [];
  const vals: any[] = [];

  if (body.name !== undefined)        { fields.push('name = ?');        vals.push(body.name); }
  if (body.slug !== undefined)        { fields.push('slug = ?');        vals.push(body.slug); }
  if (body.description !== undefined) { fields.push('description = ?'); vals.push(body.description); }
  if (body.icon !== undefined)        { fields.push('icon = ?');        vals.push(body.icon); }
  if (body.sortOrder !== undefined)   { fields.push('sort_order = ?');  vals.push(body.sortOrder); }

  if (fields.length === 0) return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });

  vals.push(existing.id);
  db.prepare(`UPDATE libraries SET ${fields.join(', ')} WHERE id = ?`).run(...vals);

  const updated = db.prepare(`SELECT * FROM libraries WHERE id = ?`).get(existing.id) as any;
  return NextResponse.json({ library: mapLib(updated) });
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const authResult = await requireAuth(req);
  if (authResult instanceof NextResponse) return authResult;

  const { slug } = await params;
  const db = getDb();
  const result = db.prepare(`DELETE FROM libraries WHERE slug = ?`).run(slug);
  if (result.changes === 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  return NextResponse.json({ ok: true });
}
