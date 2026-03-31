import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { getDb } from '@/libs/database';
import { inpxImportService } from '@/services/inpxImportService';

type Params = { params: Promise<{ slug: string; sourceId: string }> };

/**
 * GET /api/libraries/{slug}/inpx-sources/{sourceId}
 * Get a specific INPX source.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { sourceId } = await params;
  const source = inpxImportService.getSourceById(parseInt(sourceId, 10));
  if (!source) return NextResponse.json({ error: 'Source not found' }, { status: 404 });

  return NextResponse.json({ source });
}

/**
 * DELETE /api/libraries/{slug}/inpx-sources/{sourceId}
 * Remove an INPX source and all its books.
 */
export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { slug, sourceId } = await params;
  const db = getDb();

  const library = db.prepare(`SELECT id FROM libraries WHERE slug = ?`).get(slug) as any;
  if (!library) return NextResponse.json({ error: 'Library not found' }, { status: 404 });

  const source = inpxImportService.getSourceById(parseInt(sourceId, 10));
  if (!source || source.libraryId !== library.id) {
    return NextResponse.json({ error: 'Source not found' }, { status: 404 });
  }

  const result = inpxImportService.deleteSource(source.id);

  // If no more sources, revert library type
  const remaining = inpxImportService.getSourcesByLibrary(library.id);
  if (remaining.length === 0) {
    db.prepare(`UPDATE libraries SET type = 'filesystem' WHERE id = ?`).run(library.id);
  }

  return NextResponse.json({ removed: result.removed, message: 'Source removed' });
}
