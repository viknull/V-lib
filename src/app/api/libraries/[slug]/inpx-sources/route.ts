import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { inpxSourceCompatService } from '@/services/inpxSourceCompatService';
import { libraryService } from '@/services/libraryService';
import { existsSync } from 'fs';

type Params = { params: Promise<{ slug: string }> };

/**
 * GET /api/libraries/{slug}/inpx-sources
 * List all INPX sources for a library.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { slug } = await params;
  const library = libraryService.findBySlug(slug);
  if (!library) return NextResponse.json({ error: 'Library not found' }, { status: 404 });

  const sources = inpxSourceCompatService.getSourcesByLibrary(library.id);
  return NextResponse.json({ sources });
}

/**
 * POST /api/libraries/{slug}/inpx-sources
 * Add a new INPX source to a library.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { slug } = await params;
  const library = libraryService.findBySlug(slug);
  if (!library) return NextResponse.json({ error: 'Library not found' }, { status: 404 });

  const body = await req.json();
  const { name, inpxFile, archivesPath } = body;

  if (!name || !inpxFile || !archivesPath) {
    return NextResponse.json(
      { error: 'name, inpxFile, and archivesPath are required' },
      { status: 400 }
    );
  }

  if (!existsSync(inpxFile)) {
    return NextResponse.json({ error: `INPX file not found: ${inpxFile}` }, { status: 400 });
  }

  if (!existsSync(archivesPath)) {
    return NextResponse.json({ error: `Archives path not found: ${archivesPath}` }, { status: 400 });
  }

  let source;
  try {
    source = inpxSourceCompatService.createSource(library.id, name, inpxFile, archivesPath);
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }

  return NextResponse.json(
    {
      source,
      message: `Source added. Use POST .../inpx-sources/${source.id}/import to start import.`,
    },
    { status: 201 }
  );
}
