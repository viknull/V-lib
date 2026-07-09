import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { requireAdmin } from '@/libs/requireAdmin';
import { categoryService, CategoryValidationError } from '@/services/categoryService';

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
  const libraryIdNumber = Number(libraryId);
  if (!Number.isFinite(libraryIdNumber) || libraryIdNumber <= 0) {
    return NextResponse.json({ error: 'Invalid libraryId' }, { status: 400 });
  }

  return NextResponse.json({
    categories: categoryService.findByLibrary(libraryIdNumber, asTree),
  });
}

// POST /api/categories — создать категорию
export async function POST(req: NextRequest) {
  const authResult = await requireAdmin(req);
  if (authResult instanceof NextResponse) return authResult;

  const body = await req.json();
  try {
    return NextResponse.json({ category: categoryService.create(body) }, { status: 201 });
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
