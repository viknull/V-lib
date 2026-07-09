import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { adminStorageService, AdminStorageError } from '@/services/adminStorageService';

/**
 * DELETE /api/admin/clear-books?libraryId=X
 * Hard-deletes all book records for a library from the database.
 * Does NOT touch files on disk. Admin only.
 */
export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const libraryId = req.nextUrl.searchParams.get('libraryId');
  if (!libraryId || isNaN(Number(libraryId))) {
    return NextResponse.json({ error: 'libraryId is required' }, { status: 400 });
  }

  try {
    return NextResponse.json(adminStorageService.clearLibraryBooks(Number(libraryId)));
  } catch (error) {
    if (error instanceof AdminStorageError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}
