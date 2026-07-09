import { NextResponse } from 'next/server';
import { withAdmin } from '@/libs/apiResponse';
import { adminStorageService } from '@/services/adminStorageService';
import { rethrowAdminStorageError } from '@/app/api/admin/routeErrors';

/**
 * POST /api/admin/migrate-storage
 * Migrates files from old data/books/{userId}/{hash}.{ext} structure
 * to new data/libraries/{slug}/_unsorted/{title} - {author}.{ext}.
 * Admin only. Safe to re-run (idempotent on already-migrated files).
 */
export const POST = withAdmin(async () => {
  try {
    return NextResponse.json(await adminStorageService.migrateLegacyStorage());
  } catch (error) {
    rethrowAdminStorageError(error);
  }
}, { logLabel: 'Admin migrate storage API error' });

/**
 * GET /api/admin/migrate-storage
 * Returns info about the old storage: how many files exist, whether migration is needed.
 */
export const GET = withAdmin(() => {
  return NextResponse.json(adminStorageService.getLegacyStorageInfo());
}, { logLabel: 'Admin legacy storage info API error' });
