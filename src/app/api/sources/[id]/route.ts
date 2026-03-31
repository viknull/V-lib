import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { sourceService } from '@/services/sourceService';

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/sources/:id
 */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const source = sourceService.findById(Number(id));
  if (!source) return NextResponse.json({ error: 'Source not found' }, { status: 404 });
  return NextResponse.json({ source });
}

/**
 * PATCH /api/sources/:id
 * Update source name, config, or status.
 */
export async function PATCH(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const body = await req.json();
  const { name, config, status } = body;

  try {
    const updated = sourceService.update(Number(id), { name, config, status });
    if (!updated) return NextResponse.json({ error: 'Source not found' }, { status: 404 });
    return NextResponse.json({ source: updated });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 400 });
  }
}

/**
 * DELETE /api/sources/:id
 */
export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const deleted = sourceService.delete(Number(id));
  if (!deleted) return NextResponse.json({ error: 'Source not found' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
