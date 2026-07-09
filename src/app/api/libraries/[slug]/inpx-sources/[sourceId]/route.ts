import { NextResponse } from 'next/server';
import { ApiError, readRouteParams, withAdmin } from '@/libs/apiResponse';
import { inpxSourceCompatService } from '@/services/inpxSourceCompatService';
import { libraryService } from '@/services/libraryService';

type Params = { slug: string; sourceId: string };

/**
 * GET /api/libraries/{slug}/inpx-sources/{sourceId}
 * Get a specific INPX source.
 */
export const GET = withAdmin<Params>(async (_req, context) => {
  const { slug, sourceId } = await readRouteParams(context);
  const library = libraryService.findBySlug(slug);
  if (!library) throw new ApiError('Library not found', 404);

  const source = inpxSourceCompatService.getSourceById(parseInt(sourceId, 10), library.id);
  if (!source) throw new ApiError('Source not found', 404);

  return NextResponse.json({ source });
}, { logLabel: 'Library INPX source API error' });

/**
 * DELETE /api/libraries/{slug}/inpx-sources/{sourceId}
 * Remove an INPX source and all its books.
 */
export const DELETE = withAdmin<Params>(async (_req, context) => {
  const { slug, sourceId } = await readRouteParams(context);
  const library = libraryService.findBySlug(slug);
  if (!library) throw new ApiError('Library not found', 404);

  const source = inpxSourceCompatService.getSourceById(parseInt(sourceId, 10), library.id);
  if (!source) {
    throw new ApiError('Source not found', 404);
  }

  const result = inpxSourceCompatService.deleteSource(source.id);

  return NextResponse.json({ removed: result.removed, message: 'Source removed' });
}, { logLabel: 'Delete library INPX source API error' });
