import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { adminStorageService, AdminStorageError } from '@/services/adminStorageService';

/**
 * POST /api/admin/migrate-storage
 * Migrates files from old data/books/{userId}/{hash}.{ext} structure
 * to new data/libraries/{slug}/_unsorted/{title} - {author}.{ext}.
 * Admin only. Safe to re-run (idempotent on already-migrated files).
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  try {
    return NextResponse.json(await adminStorageService.migrateLegacyStorage());
  } catch (error) {
    if (error instanceof AdminStorageError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}

/**
 * GET /api/admin/migrate-storage
 * Returns info about the old storage: how many files exist, whether migration is needed.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  return NextResponse.json(adminStorageService.getLegacyStorageInfo());
}
