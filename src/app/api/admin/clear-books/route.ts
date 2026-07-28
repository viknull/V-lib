import { NextResponse } from 'next/server';
import { ApiError, parsePositiveInt, withAdmin } from '@/libs/apiResponse';
import { adminStorageService } from '@/services/adminStorageService';
import { rethrowAdminStorageError } from '@/app/api/admin/routeErrors';

/**
 * DELETE /api/admin/clear-books?libraryId=X
 * Hard-deletes all book records for a library from the database.
 * Does NOT touch files on disk. Admin only.
 */
export const DELETE = withAdmin((req) => {
  const libraryId = parsePositiveInt(req.nextUrl.searchParams.get('libraryId'));
  if (!libraryId) {
    throw new ApiError('libraryId is required', 400);
  }

  try {
    return NextResponse.json(adminStorageService.clearLibraryBooks(libraryId));
  } catch (error) {
    rethrowAdminStorageError(error);
  }
}, { logLabel: 'Admin clear books API error' });
