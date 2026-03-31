import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { getDb } from '@/libs/database';
import { inpxImportService } from '@/services/inpxImportService';

type Params = { params: Promise<{ slug: string; sourceId: string }> };

/**
 * POST /api/libraries/{slug}/inpx-sources/{sourceId}/import
 * Start importing books from an INPX source. Runs asynchronously.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { slug, sourceId: sourceIdStr } = await params;
  const db = getDb();

  const library = db.prepare(`SELECT * FROM libraries WHERE slug = ?`).get(slug) as any;
  if (!library) return NextResponse.json({ error: 'Library not found' }, { status: 404 });

  const sourceId = parseInt(sourceIdStr, 10);
  const source = inpxImportService.getSourceById(sourceId);
  if (!source || source.libraryId !== library.id) {
    return NextResponse.json({ error: 'Source not found' }, { status: 404 });
  }

  // Check for running job
  const running = db.prepare(
    `SELECT id FROM scan_jobs WHERE library_id = ? AND status = 'running'`
  ).get(library.id) as { id: number } | undefined;

  if (running) {
    return NextResponse.json(
      { error: 'Import already running', jobId: running.id },
      { status: 409 }
    );
  }

  // Parse force flag
  const body = await req.json().catch(() => ({}));
  const force = body.force === true;

  // Create scan job
  const jobResult = db.prepare(`
    INSERT INTO scan_jobs (library_id, status, started_at)
    VALUES (?, 'running', datetime('now'))
  `).run(library.id);
  const jobId = jobResult.lastInsertRowid as number;

  // Run import asynchronously
  inpxImportService.runImport(jobId, sourceId, library.id, force).catch((err) => {
    console.error(`[INPX] Import job ${jobId} crashed:`, err);
    db.prepare(
      `UPDATE scan_jobs SET status='failed', error_log=?, completed_at=datetime('now') WHERE id=?`
    ).run(JSON.stringify([String(err)]), jobId);
  });

  return NextResponse.json({ jobId, status: 'running' }, { status: 202 });
}
