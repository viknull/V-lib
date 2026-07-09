import { NextResponse } from 'next/server';
import { ApiError, withAdmin } from '@/libs/apiResponse';
import { adminJobService } from '@/services/adminJobService';
import { inpxExportService } from '@/services/inpxExportService';
import type { InpxExportJobPayload } from '@/types/admin';

export const POST = withAdmin(async (req) => {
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
    throw new ApiError('outputDir is required', 400);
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
}, { logLabel: 'Admin INPX export API error' });
