import { NextResponse } from 'next/server';
import { ApiError, readRouteParams, withAdmin } from '@/libs/apiResponse';
import { inpxSourceCompatService } from '@/services/inpxSourceCompatService';
import { libraryService } from '@/services/libraryService';
import { existsSync } from 'fs';

type Params = { slug: string };

/**
 * GET /api/libraries/{slug}/inpx-sources
 * List all INPX sources for a library.
 */
export const GET = withAdmin<Params>(async (_req, context) => {
  const { slug } = await readRouteParams(context);
  const library = libraryService.findBySlug(slug);
  if (!library) throw new ApiError('Library not found', 404);

  const sources = inpxSourceCompatService.getSourcesByLibrary(library.id);
  return NextResponse.json({ sources });
}, { logLabel: 'Library INPX sources API error' });

/**
 * POST /api/libraries/{slug}/inpx-sources
 * Add a new INPX source to a library.
 */
export const POST = withAdmin<Params>(async (req, context) => {
  const { slug } = await readRouteParams(context);
  const library = libraryService.findBySlug(slug);
  if (!library) throw new ApiError('Library not found', 404);

  const body = await req.json();
  const { name, inpxFile, archivesPath } = body;

  if (!name || !inpxFile || !archivesPath) {
    throw new ApiError('name, inpxFile, and archivesPath are required', 400);
  }

  if (!existsSync(inpxFile)) {
    throw new ApiError(`INPX file not found: ${inpxFile}`, 400);
  }

  if (!existsSync(archivesPath)) {
    throw new ApiError(`Archives path not found: ${archivesPath}`, 400);
  }

  let source;
  try {
    source = inpxSourceCompatService.createSource(library.id, name, inpxFile, archivesPath);
  } catch (err: any) {
    throw new ApiError(err.message, 400);
  }

  return NextResponse.json(
    {
      source,
      message: `Source added. Use POST .../inpx-sources/${source.id}/import to start import.`,
    },
    { status: 201 }
  );
}, { logLabel: 'Create library INPX source API error' });
