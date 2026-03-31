import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { sourceService } from '@/services/sourceService';

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/sources/:id/jobs
 * List import jobs for this source. Optional ?limit=N (default 10)
 */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const sourceId = Number(id);
  const source = sourceService.findById(sourceId);
  if (!source) return NextResponse.json({ error: 'Source not found' }, { status: 404 });

  const limit = Number(req.nextUrl.searchParams.get('limit')) || 10;
  const jobs = sourceService.getJobsBySource(sourceId, limit);

  return NextResponse.json({ jobs });
}
