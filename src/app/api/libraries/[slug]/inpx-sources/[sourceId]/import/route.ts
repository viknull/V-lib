import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { importService } from '@/services/importService';
import { inpxSourceCompatService } from '@/services/inpxSourceCompatService';
import { libraryService } from '@/services/libraryService';
import { sourceService } from '@/services/sourceService';

type Params = { params: Promise<{ slug: string; sourceId: string }> };

/**
 * POST /api/libraries/{slug}/inpx-sources/{sourceId}/import
 * Start importing books from an INPX source. Runs asynchronously.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { slug, sourceId: sourceIdStr } = await params;

  const library = libraryService.findBySlug(slug);
  if (!library) return NextResponse.json({ error: 'Library not found' }, { status: 404 });

  const sourceId = parseInt(sourceIdStr, 10);
  const source = inpxSourceCompatService.findCanonicalById(sourceId, library.id);
  if (!source) {
    return NextResponse.json({ error: 'Source not found' }, { status: 404 });
  }

  // Check for running job
  const running = sourceService
    .getJobsBySource(source.id, 5)
    .find((job) => job.status === 'pending' || job.status === 'running' || job.status === 'cancelling');

  if (running) {
    return NextResponse.json(
      { error: 'Import already running', jobId: running.id, job: running },
      { status: 409 }
    );
  }

  // Parse force flag
  const body = await req.json().catch(() => ({}));
  const force = body.force === true;

  const job = sourceService.createJob(source.id);

  // Run import asynchronously
  importService.runImport(source.id, {
    jobId: job.id,
    incremental: !force,
  }).catch(() => { /* errors are captured in import_jobs */ });

  return NextResponse.json({ jobId: job.id, status: job.status, job }, { status: 202 });
}
