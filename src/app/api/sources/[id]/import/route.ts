import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { sourceService } from '@/services/sourceService';
import { importService } from '@/services/importService';

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/sources/:id/import
 * Start import from this source.
 * Body (optional): { force?: boolean, limit?: number, languages?: string[], formats?: string[] }
 */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const sourceId = Number(id);
  const source = sourceService.findById(sourceId);
  if (!source) return NextResponse.json({ error: 'Source not found' }, { status: 404 });

  // Check if already importing
  if (source.status === 'syncing') {
    const jobs = sourceService.getJobsBySource(sourceId, 1);
    const running = jobs.find(j => j.status === 'running');
    if (running) {
      return NextResponse.json(
        { error: 'Import already running', job: running },
        { status: 409 },
      );
    }
  }

  let body: any = {};
  try { body = await req.json(); } catch { /* no body is fine */ }

  // Start import in background (don't await)
  const job = sourceService.createJob(sourceId);
  importService.runImport(sourceId, {
    jobId: job.id,
    incremental: !body.force,
    limit: body.limit,
    languages: body.languages,
    formats: body.formats,
  }).catch(() => { /* errors are captured in job */ });

  return NextResponse.json({ job }, { status: 202 });
}

/**
 * DELETE /api/sources/:id/import
 * Cancel a running import for this source.
 */
export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const sourceId = Number(id);

  const cancelled = importService.cancelImport(sourceId);
  if (!cancelled) {
    return NextResponse.json({ error: 'No running import for this source' }, { status: 404 });
  }

  return NextResponse.json({ ok: true, message: 'Cancellation requested' });
}
