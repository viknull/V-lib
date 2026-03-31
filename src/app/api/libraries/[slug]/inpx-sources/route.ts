import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { getDb } from '@/libs/database';
import { inpxImportService } from '@/services/inpxImportService';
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
  const db = getDb();

  const library = db.prepare(`SELECT id FROM libraries WHERE slug = ?`).get(slug) as any;
  if (!library) return NextResponse.json({ error: 'Library not found' }, { status: 404 });

  const sources = inpxImportService.getSourcesByLibrary(library.id);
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
  const db = getDb();

  const library = db.prepare(`SELECT * FROM libraries WHERE slug = ?`).get(slug) as any;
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

  // Ensure library type is 'inpx'
  if (library.type !== 'inpx') {
    db.prepare(`UPDATE libraries SET type = 'inpx' WHERE id = ?`).run(library.id);
  }

  const source = inpxImportService.createSource(library.id, name, inpxFile, archivesPath);

  return NextResponse.json(
    {
      source,
      message: `Source added. Use POST .../inpx-sources/${source.id}/import to start import.`,
    },
    { status: 201 }
  );
}
