import { NextResponse } from 'next/server';
import { ApiError, readRouteParams, withAdmin } from '@/libs/apiResponse';
import { importService } from '@/services/importService';
import { inpxSourceCompatService } from '@/services/inpxSourceCompatService';
import { libraryService } from '@/services/libraryService';

type Params = { slug: string; sourceId: string };

/**
 * POST /api/libraries/{slug}/inpx-sources/{sourceId}/import
 * Start importing books from an INPX source. Runs asynchronously.
 */
export const POST = withAdmin<Params>(async (req, context) => {
  const { slug, sourceId: sourceIdStr } = await readRouteParams(context);

  const library = libraryService.findBySlug(slug);
  if (!library) throw new ApiError('Library not found', 404);

  const sourceId = parseInt(sourceIdStr, 10);
  const source = inpxSourceCompatService.findCanonicalById(sourceId, library.id);
  if (!source) {
    throw new ApiError('Source not found', 404);
  }

  // Parse force flag
  const body = await req.json().catch(() => ({}));
  const force = body.force === true;

  const started = importService.startImport(source.id, {
    incremental: !force,
  });

  if (started.conflict) {
    return NextResponse.json(
      { error: 'Another catalog write job is already running', jobId: started.job.id, job: started.job },
      { status: 409 },
    );
  }

  return NextResponse.json(
    { jobId: started.job.id, status: started.job.status, job: started.job },
    { status: 202 },
  );
}, { logLabel: 'Library INPX import API error' });
