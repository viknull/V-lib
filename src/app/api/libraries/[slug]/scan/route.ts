import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { getDb } from '@/libs/database';
import { getDataDir, validateRootPath, resolveLibraryPath } from '@/utils/fileUtils';
import { runScan } from '@/services/scanService';
import { inpxImportService } from '@/services/inpxImportService';
import { existsSync } from 'fs';
import { join } from 'path';

type Params = { params: Promise<{ slug: string }> };

const STALE_TIMEOUT_MS = 60 * 60 * 1000; // 1 hour

/** Marks scan_jobs that have been 'running' for >1h as 'failed' */
function expireStaleJobs(libraryId: number): void {
  const db = getDb();
  // Use SQLite's own datetime arithmetic to avoid JS/SQLite date format mismatch
  const staleSeconds = Math.floor(STALE_TIMEOUT_MS / 1000);
  db.prepare(`
    UPDATE scan_jobs SET status = 'failed', error_log = '["Timed out"]', completed_at = datetime('now')
    WHERE library_id = ? AND status = 'running'
      AND started_at < datetime('now', '-' || ? || ' seconds')
  `).run(libraryId, staleSeconds);
}

/**
 * POST /api/libraries/{slug}/scan
 * Starts a background scan for the library. Admin only.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { slug } = await params;
  const db = getDb();

  const library = db.prepare(`SELECT * FROM libraries WHERE slug = ?`).get(slug) as any;
  if (!library) return NextResponse.json({ error: 'Library not found' }, { status: 404 });

  expireStaleJobs(library.id);

  // Check for running job
  const running = db.prepare(
    `SELECT id FROM scan_jobs WHERE library_id = ? AND status = 'running'`
  ).get(library.id) as { id: number } | undefined;

  if (running) {
    return NextResponse.json(
      { error: 'Scan already running', jobId: running.id },
      { status: 409 }
    );
  }

  // Handle INPX libraries — rescan all sources
  if (library.type === 'inpx') {
    const jobResult = db.prepare(`
      INSERT INTO scan_jobs (library_id, status, started_at)
      VALUES (?, 'running', datetime('now'))
    `).run(library.id);
    const jobId = jobResult.lastInsertRowid as number;

    inpxImportService.rescanAll(jobId, library.id).catch((err) => {
      console.error(`[INPX] Rescan job ${jobId} crashed:`, err);
      db.prepare(
        `UPDATE scan_jobs SET status='failed', error_log=?, completed_at=datetime('now') WHERE id=?`
      ).run(JSON.stringify([String(err)]), jobId);
    });

    return NextResponse.json({ jobId, status: 'running' }, { status: 202 });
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

  // Create job
  const jobResult = db.prepare(`
    INSERT INTO scan_jobs (library_id, status, started_at)
    VALUES (?, 'running', datetime('now'))
  `).run(library.id);
  const jobId = jobResult.lastInsertRowid as number;

  // Start scan asynchronously (fire-and-forget)
  runScan(jobId, library.id, rootAbsPath).catch((err) => {
    console.error(`[SCAN] Job ${jobId} crashed:`, err);
    db.prepare(
      `UPDATE scan_jobs SET status='failed', error_log=?, completed_at=datetime('now') WHERE id=?`
    ).run(JSON.stringify([String(err)]), jobId);
  });

  return NextResponse.json({ jobId, status: 'running' }, { status: 202 });
}

/**
 * GET /api/libraries/{slug}/scan/status
 * Returns the current/latest scan job status.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { slug } = await params;
  const db = getDb();

  const library = db.prepare(`SELECT id FROM libraries WHERE slug = ?`).get(slug) as any;
  if (!library) return NextResponse.json({ error: 'Library not found' }, { status: 404 });

  expireStaleJobs(library.id);

  const job = db.prepare(`
    SELECT * FROM scan_jobs WHERE library_id = ?
    ORDER BY created_at DESC LIMIT 1
  `).get(library.id) as any;

  if (!job) return NextResponse.json({ job: null });

  return NextResponse.json({
    job: {
      id: job.id,
      status: job.status,
      totalFiles: job.total_files,
      processedFiles: job.processed_files,
      added: job.added,
      updated: job.updated,
      moved: job.moved,
      removed: job.removed,
      errors: job.errors,
      errorLog: job.error_log ? JSON.parse(job.error_log) : [],
      startedAt: job.started_at,
      completedAt: job.completed_at,
    },
  });
}
