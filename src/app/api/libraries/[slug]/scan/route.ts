import { NextResponse } from 'next/server';
import { ApiError, readRouteParams, withAdmin } from '@/libs/apiResponse';
import { validateRootPath, resolveLibraryPath } from '@/utils/fileUtils';
import { startFilesystemScanWorker } from '@/services/filesystemScanService';
import { inpxScanCompatService } from '@/services/inpxScanCompatService';
import { libraryService } from '@/services/libraryService';
import { scanJobService } from '@/services/scanJobService';
import { sourceService } from '@/services/sourceService';
import { existsSync } from 'fs';

type Params = { slug: string };

const STALE_TIMEOUT_MS = 60 * 60 * 1000; // 1 hour

/**
 * POST /api/libraries/{slug}/scan
 * Starts a background scan for the library. Admin only.
 */
export const POST = withAdmin<Params>(async (req, context) => {
  const { slug } = await readRouteParams(context);

  const library = libraryService.findBySlug(slug);
  if (!library) throw new ApiError('Library not found', 404);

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
    throw new ApiError(validation.error ?? 'Invalid root path', 400);
  }

  const rootAbsPath = resolveLibraryPath(rootPath);
  if (!existsSync(rootAbsPath)) {
    throw new ApiError(`Root path does not exist: ${rootPath}`, 400);
  }

  const coversPath = sourceService.getFirstFilesystemCoversPath();

  // Create job
  const job = scanJobService.createRunning(library.id);

  const start = startFilesystemScanWorker({
    jobId: job.id,
    libraryId: library.id,
    rootAbsPath,
    coversPath,
  });
  if (!start.started) {
    return NextResponse.json(
      { error: 'Another catalog write job is already running', jobId: job.id, holder: start.holderOwner },
      { status: 409 },
    );
  }

  return NextResponse.json({ jobId: job.id, status: job.status }, { status: 202 });
}, { logLabel: 'Library scan API error' });

/**
 * GET /api/libraries/{slug}/scan/status
 * Returns the current/latest scan job status.
 */
export const GET = withAdmin<Params>(async (_req, context) => {
  const { slug } = await readRouteParams(context);

  const library = libraryService.findBySlug(slug);
  if (!library) throw new ApiError('Library not found', 404);

  if (inpxScanCompatService.hasSources(library.id)) {
    return NextResponse.json({ job: inpxScanCompatService.getLatest(library.id) ?? null });
  }

  scanJobService.expireStale(library.id, STALE_TIMEOUT_MS);

  const job = scanJobService.getLatest(library.id);

  if (!job) return NextResponse.json({ job: null });

  return NextResponse.json({ job });
}, { logLabel: 'Library scan status API error' });
