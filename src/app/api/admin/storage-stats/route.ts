import { NextResponse } from 'next/server';
import { withAdmin } from '@/libs/apiResponse';
import { adminStorageService } from '@/services/adminStorageService';

/**
 * GET /api/admin/storage-stats
 * Returns per-library stats: book count, total size, and last scan summary.
 */
export const GET = withAdmin(() => {
  return NextResponse.json(adminStorageService.getStorageStats());
}, { logLabel: 'Admin storage stats API error' });
