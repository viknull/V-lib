import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { inpxSourceCompatService } from '@/services/inpxSourceCompatService';
import { libraryService } from '@/services/libraryService';

type Params = { params: Promise<{ slug: string; sourceId: string }> };

/**
 * GET /api/libraries/{slug}/inpx-sources/{sourceId}
 * Get a specific INPX source.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { slug, sourceId } = await params;
  const library = libraryService.findBySlug(slug);
  if (!library) return NextResponse.json({ error: 'Library not found' }, { status: 404 });

  const source = inpxSourceCompatService.getSourceById(parseInt(sourceId, 10), library.id);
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
  const library = libraryService.findBySlug(slug);
  if (!library) return NextResponse.json({ error: 'Library not found' }, { status: 404 });

  const source = inpxSourceCompatService.getSourceById(parseInt(sourceId, 10), library.id);
  if (!source) {
    return NextResponse.json({ error: 'Source not found' }, { status: 404 });
  }

  const result = inpxSourceCompatService.deleteSource(source.id);

  return NextResponse.json({ removed: result.removed, message: 'Source removed' });
}
