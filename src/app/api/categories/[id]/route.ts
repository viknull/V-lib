import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { categoryService, CategoryValidationError } from '@/services/categoryService';

type Params = { params: Promise<{ id: string }> };

export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const catId = parseInt(id, 10);
  if (isNaN(catId)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

  if (!categoryService.delete(catId)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const catId = parseInt(id, 10);
  if (isNaN(catId)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

  const body = await req.json();
  if (!['name', 'slug', 'description', 'sortOrder', 'parentId'].some((key) => key in body)) {
    return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });
  }

  try {
    const updated = categoryService.update(catId, body);
    if (!updated) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ category: updated });
  } catch (e: any) {
    if (e instanceof CategoryValidationError) {
      return NextResponse.json({ error: e.message }, { status: 400 });
    }
    if (e?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return NextResponse.json({ error: 'Slug already exists in this library' }, { status: 409 });
    }
    throw e;
  }
}
