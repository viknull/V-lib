import '@/libs/polyfills';
import { NextRequest, NextResponse } from 'next/server';
import { internalError, jsonError } from '@/libs/apiResponse';
import { requireAuth } from '@/libs/requireAuth';
import { BookUploadError, bookUploadService } from '@/services/bookUploadService';

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const formData = await request.formData();
    const file = formData.get('file') as File;
    const libraryId = formData.get('libraryId') ? Number(formData.get('libraryId')) : 1;
    const categoryId = formData.get('categoryId') ? Number(formData.get('categoryId')) : null;

    const result = await bookUploadService.uploadBook({ file, libraryId, categoryId });
    return NextResponse.json({ book: result.book }, { status: result.statusCode });
  } catch (error) {
    if (error instanceof BookUploadError) {
      return jsonError(error.message, error.statusCode);
    }

    console.error('[UPLOAD] Error:', error);
    return internalError();
  }
}
