import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { validateRootPath, resolveLibraryPath } from '@/utils/fileUtils';
import { runScan } from '@/services/scanService';
import { inpxScanCompatService } from '@/services/inpxScanCompatService';
import { libraryService } from '@/services/libraryService';
import { scanJobService } from '@/services/scanJobService';
import { sourceService } from '@/services/sourceService';
import { existsSync } from 'fs';

type Params = { params: Promise<{ slug: string }> };

const STALE_TIMEOUT_MS = 60 * 60 * 1000; // 1 hour

/**
 * POST /api/libraries/{slug}/scan
 * Starts a background scan for the library. Admin only.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { slug } = await params;

  const library = libraryService.findBySlug(slug);
  if (!library) return NextResponse.json({ error: 'Library not found' }, { status: 404 });

  const hasInpxSources = inpxScanCompatService.hasSources(library.id);

  // Handle INPX libraries through canonical sources + import_jobs.
  if (hasInpxSources) {
    const running = inpxScanCompatService.findRunning(library.id);
    if (running) {
      return NextResponse.json(
        { error: 'Import already running', jobId: running.id, job: running },
        { status: 409 }
      );
    }

    if (!hasInpxSources) {
      return NextResponse.json({ error: 'No INPX sources configured' }, { status: 400 });
    }

    const body = await req.json().catch(() => ({}));
    const jobs = inpxScanCompatService.startRescan(library.id, body.force === true);
    const firstJob = jobs[0];
    return NextResponse.json(
      { jobId: firstJob?.id ?? null, status: firstJob?.status ?? 'pending', jobs },
      { status: 202 }
    );
  }

  scanJobService.expireStale(library.id, STALE_TIMEOUT_MS);

  // Check for running job
  const running = scanJobService.findRunning(library.id);

  if (running) {
    return NextResponse.json(
      { error: 'Scan already running', jobId: running.id },
      { status: 409 }
    );
  }

  // Validate rootPath (filesystem libraries)
  const rootPath = `libraries/${library.slug}`;
  const validation = validateRootPath(rootPath);
  if (!validation.valid) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const rootAbsPath = resolveLibraryPath(rootPath);
  if (!existsSync(rootAbsPath)) {
    return NextResponse.json(
      { error: `Root path does not exist: ${rootPath}` },
      { status: 400 }
    );
  }

  const coversPath = sourceService.getFirstFilesystemCoversPath();

  // Create job
  const job = scanJobService.createRunning(library.id);

  // Start scan asynchronously (fire-and-forget)
  runScan(job.id, library.id, rootAbsPath, coversPath).catch((err) => {
    console.error(`[SCAN] Job ${job.id} crashed:`, err);
    scanJobService.markFailed(job.id, err);
  });

  return NextResponse.json({ jobId: job.id, status: job.status }, { status: 202 });
}

/**
 * GET /api/libraries/{slug}/scan/status
 * Returns the current/latest scan job status.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { slug } = await params;

  const library = libraryService.findBySlug(slug);
  if (!library) return NextResponse.json({ error: 'Library not found' }, { status: 404 });

  if (inpxScanCompatService.hasSources(library.id)) {
    return NextResponse.json({ job: inpxScanCompatService.getLatest(library.id) ?? null });
  }

  scanJobService.expireStale(library.id, STALE_TIMEOUT_MS);

  const job = scanJobService.getLatest(library.id);

  if (!job) return NextResponse.json({ job: null });

  return NextResponse.json({ job });
}
