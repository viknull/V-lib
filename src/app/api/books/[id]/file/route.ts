import { NextResponse } from 'next/server';
import { ApiError, withAuth } from '@/libs/apiResponse';
import { readRequiredBook, type BookRouteParams } from '@/libs/bookRouteGuards';
import { bookFileService, BookFileServiceError } from '@/services/bookFileService';

export const GET = withAuth<BookRouteParams>(async (request, context) => {
  const { book } = await readRequiredBook(context);
  const formatParam = request.nextUrl.searchParams.get('format');
  const payload = await (async () => {
    try {
      return await bookFileService.getBookFilePayload(book, {
        format: formatParam,
        download: request.nextUrl.searchParams.get('download') === '1',
      });
    } catch (error) {
      if (error instanceof BookFileServiceError) {
        throw new ApiError(error.message, error.status, error.detail || undefined);
      }
      throw error;
    }
  })();
  // ASCII-safe fallback for filename (replace non-ASCII with _)
  const asciiFallback = payload.downloadName.replace(/[^\x20-\x7E]/g, '_');
  // RFC 5987 encoding for non-ASCII filenames
  const encoded = encodeURIComponent(payload.downloadName).replace(/'/g, '%27');
  const body = payload.content.buffer.slice(
    payload.content.byteOffset,
    payload.content.byteOffset + payload.content.byteLength,
  ) as ArrayBuffer;

  return new NextResponse(body, {
    headers: {
      'Content-Type': payload.mimeType,
      'Content-Disposition': `inline; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`,
    },
  });
}, { logLabel: 'Book file error' });
