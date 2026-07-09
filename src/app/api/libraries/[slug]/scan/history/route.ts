import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { inpxScanCompatService } from '@/services/inpxScanCompatService';
import { libraryService } from '@/services/libraryService';
import { scanJobService } from '@/services/scanJobService';

type Params = { params: Promise<{ slug: string }> };

/**
 * GET /api/libraries/{slug}/scan/history
 * Returns the last 20 scan jobs for this library.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { slug } = await params;
  const library = libraryService.findBySlug(slug);
  if (!library) return NextResponse.json({ error: 'Library not found' }, { status: 404 });

  if (inpxScanCompatService.hasSources(library.id)) {
    return NextResponse.json({ jobs: inpxScanCompatService.listJobs(library.id, 20) });
  }

  return NextResponse.json({ jobs: scanJobService.listByLibrary(library.id, 20) });
}
