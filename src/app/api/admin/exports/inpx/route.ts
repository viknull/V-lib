import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { adminJobService } from '@/services/adminJobService';
import { inpxExportService } from '@/services/inpxExportService';
import type { InpxExportJobPayload } from '@/types/admin';

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  let body: Partial<InpxExportJobPayload> = {};
  try {
    body = await req.json();
  } catch {}

  const payload: InpxExportJobPayload = {
    outputDir: String(body.outputDir || '').trim(),
    libraryId: body.libraryId ? Number(body.libraryId) : undefined,
    batchSize: Math.max(1, Number(body.batchSize) || 1000),
    sourceLib: String(body.sourceLib || 'book-lib').trim() || 'book-lib',
    includeFiles: body.includeFiles !== false,
    includeCovers: body.includeCovers !== false,
    includeAnnotations: body.includeAnnotations !== false,
  };

  if (!payload.outputDir) {
    return NextResponse.json({ error: 'outputDir is required' }, { status: 400 });
  }

  const running = adminJobService.findLatestRunning('inpx_export');
  if (running) {
    return NextResponse.json(
      { error: 'Export already running', job: running },
      { status: 409 },
    );
  }

  const job = inpxExportService.startExport(payload);
  return NextResponse.json({ job }, { status: 202 });
}
