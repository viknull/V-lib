import { NextResponse } from 'next/server';
import { ApiError, readRouteParams, withAdmin } from '@/libs/apiResponse';
import { inpxScanCompatService } from '@/services/inpxScanCompatService';
import { libraryService } from '@/services/libraryService';
import { scanJobService } from '@/services/scanJobService';

type Params = { slug: string };

/**
 * GET /api/libraries/{slug}/scan/history
 * Returns the last 20 scan jobs for this library.
 */
export const GET = withAdmin<Params>(async (_req, context) => {
  const { slug } = await readRouteParams(context);
  const library = libraryService.findBySlug(slug);
  if (!library) throw new ApiError('Library not found', 404);

  if (inpxScanCompatService.hasSources(library.id)) {
    return NextResponse.json({ jobs: inpxScanCompatService.listJobs(library.id, 20) });
  }

  return NextResponse.json({ jobs: scanJobService.listByLibrary(library.id, 20) });
}, { logLabel: 'Library scan history API error' });
