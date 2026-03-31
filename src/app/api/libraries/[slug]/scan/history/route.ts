import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { getDb } from '@/libs/database';

type Params = { params: Promise<{ slug: string }> };

/**
 * GET /api/libraries/{slug}/scan/history
 * Returns the last 20 scan jobs for this library.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { slug } = await params;
  const db = getDb();

  const library = db.prepare(`SELECT id FROM libraries WHERE slug = ?`).get(slug) as any;
  if (!library) return NextResponse.json({ error: 'Library not found' }, { status: 404 });

  const jobs = db.prepare(`
    SELECT * FROM scan_jobs WHERE library_id = ?
    ORDER BY created_at DESC LIMIT 20
  `).all(library.id) as any[];

  return NextResponse.json({
    jobs: jobs.map((job) => ({
      id: job.id,
      status: job.status,
      totalFiles: job.total_files,
      processedFiles: job.processed_files,
      added: job.added,
      updated: job.updated,
      moved: job.moved,
      removed: job.removed,
      errors: job.errors,
      startedAt: job.started_at,
      completedAt: job.completed_at,
    })),
  });
}
