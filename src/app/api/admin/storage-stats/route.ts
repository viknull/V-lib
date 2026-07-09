import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { adminStorageService } from '@/services/adminStorageService';

/**
 * GET /api/admin/storage-stats
 * Returns per-library stats: book count, total size, and last scan summary.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  return NextResponse.json(adminStorageService.getStorageStats());
}
