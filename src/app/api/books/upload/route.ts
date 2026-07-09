import '@/libs/polyfills';
import { NextResponse } from 'next/server';
import { ApiError, withAuth } from '@/libs/apiResponse';
import { BookUploadError, bookUploadService } from '@/services/bookUploadService';

export const POST = withAuth(async (request) => {
  try {
    const formData = await request.formData();
    const file = formData.get('file') as File;
    const libraryId = formData.get('libraryId') ? Number(formData.get('libraryId')) : 1;
    const categoryId = formData.get('categoryId') ? Number(formData.get('categoryId')) : null;

    const result = await bookUploadService.uploadBook({ file, libraryId, categoryId });
    return NextResponse.json({ book: result.book }, { status: result.statusCode });
  } catch (error) {
    if (error instanceof BookUploadError) {
      throw new ApiError(error.message, error.statusCode);
    }

    throw error;
  }
}, { logLabel: '[UPLOAD] Error:' });
