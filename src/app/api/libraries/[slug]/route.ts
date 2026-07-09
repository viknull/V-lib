import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { requireAdmin } from '@/libs/requireAdmin';
import { libraryService } from '@/services/libraryService';

type Params = { params: Promise<{ slug: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const authResult = await requireAuth(req);
  if (authResult instanceof NextResponse) return authResult;

  const { slug } = await params;
  const library = libraryService.findBySlug(slug);
  if (!library) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  return NextResponse.json({ library });
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const authResult = await requireAdmin(req);
  if (authResult instanceof NextResponse) return authResult;

  const { slug } = await params;
  const body = await req.json();
  if (!['name', 'slug', 'description', 'icon', 'sortOrder'].some((key) => key in body)) {
    return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });
  }

  try {
    const updated = libraryService.updateBySlug(slug, body);
    if (!updated) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ library: updated });
  } catch (e: any) {
    if (e?.message === 'name and slug are required' || e?.message === 'name is required' || e?.message === 'slug is required') {
      return NextResponse.json({ error: e.message }, { status: 400 });
    }
    if (e?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return NextResponse.json({ error: 'Slug already exists' }, { status: 409 });
    }
    throw e;
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const authResult = await requireAdmin(req);
  if (authResult instanceof NextResponse) return authResult;

  const { slug } = await params;
  if (!libraryService.deleteBySlug(slug)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
