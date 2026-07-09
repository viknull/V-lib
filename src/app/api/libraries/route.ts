import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { requireAdmin } from '@/libs/requireAdmin';
import { libraryService } from '@/services/libraryService';

export async function GET(req: NextRequest) {
  const authResult = await requireAuth(req);
  if (authResult instanceof NextResponse) return authResult;

  return NextResponse.json({ libraries: libraryService.findAll() });
}

export async function POST(req: NextRequest) {
  const authResult = await requireAdmin(req);
  if (authResult instanceof NextResponse) return authResult;

  const body = await req.json();
  try {
    return NextResponse.json({ library: libraryService.create(body) }, { status: 201 });
  } catch (e: any) {
    if (e?.message === 'name and slug are required') {
      return NextResponse.json({ error: e.message }, { status: 400 });
    }
    if (e?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return NextResponse.json({ error: 'Slug already exists' }, { status: 409 });
    }
    throw e;
  }
}
