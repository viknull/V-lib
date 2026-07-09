import { NextResponse } from 'next/server';
import { ApiError, readRouteParams, withAdmin } from '@/libs/apiResponse';
import { sourceService } from '@/services/sourceService';
import { importService } from '@/services/importService';

type Params = { id: string };

/**
 * POST /api/sources/:id/import
 * Start import from this source.
 * Body (optional): { force?: boolean, limit?: number, languages?: string[], formats?: string[] }
 */
export const POST = withAdmin<Params>(async (req, context) => {
  const { id } = await readRouteParams(context);
  const sourceId = Number(id);
  const source = sourceService.findById(sourceId);
  if (!source) throw new ApiError('Source not found', 404);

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
}, { logLabel: 'Source import API error' });

/**
 * DELETE /api/sources/:id/import
 * Cancel a running import for this source.
 */
export const DELETE = withAdmin<Params>(async (_req, context) => {
  const { id } = await readRouteParams(context);
  const sourceId = Number(id);

  const cancelled = importService.cancelImport(sourceId);
  if (!cancelled) {
    throw new ApiError('No running import for this source', 404);
  }

  return NextResponse.json({ ok: true, message: 'Cancellation requested' });
}, { logLabel: 'Source import cancel API error' });
