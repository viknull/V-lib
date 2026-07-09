import { NextResponse } from 'next/server';
import { ApiError, readRouteParams, withAdmin } from '@/libs/apiResponse';
import { sourceService } from '@/services/sourceService';

type Params = { id: string };

/**
 * GET /api/sources/:id/jobs
 * List import jobs for this source. Optional ?limit=N (default 10)
 */
export const GET = withAdmin<Params>(async (req, context) => {
  const { id } = await readRouteParams(context);
  const sourceId = Number(id);
  const source = sourceService.findById(sourceId);
  if (!source) throw new ApiError('Source not found', 404);

  const limit = Number(req.nextUrl.searchParams.get('limit')) || 10;
  const jobs = sourceService.getJobsBySource(sourceId, limit);

  return NextResponse.json({ jobs });
}, { logLabel: 'Source jobs API error' });
