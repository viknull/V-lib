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

  const outputDir = String(body.outputDir || '').trim();
  const batchSize = Number(body.batchSize ?? 1000);
  const sourceLib = String(body.sourceLib || 'book-lib').trim() || 'book-lib';
  const libraryId = body.libraryId == null ? undefined : Number(body.libraryId);
  const snapshotMode = body.snapshotMode ?? 'watermark';

  if (!outputDir || outputDir.length > 1_024) {
    throw new ApiError('outputDir is required and must be at most 1024 characters', 400);
  }
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 5_000) {
    throw new ApiError('batchSize must be an integer from 1 to 5000', 400);
  }
  if (libraryId != null && (!Number.isSafeInteger(libraryId) || libraryId < 1)) {
    throw new ApiError('libraryId must be a positive integer', 400);
  }
  if (sourceLib.length > 128 || /[\r\n\u0000-\u0004]/.test(sourceLib)) {
    throw new ApiError('sourceLib contains unsupported characters', 400);
  }
  if (snapshotMode !== 'watermark' && snapshotMode !== 'database') {
    throw new ApiError('snapshotMode must be either watermark or database', 400);
  }

  const payload: InpxExportJobPayload = {
    outputDir,
    libraryId,
    snapshotMode,
    batchSize,
    sourceLib,
    includeFiles: body.includeFiles !== false,
    includeCovers: body.includeCovers !== false,
    includeAnnotations: body.includeAnnotations !== false,
  };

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
