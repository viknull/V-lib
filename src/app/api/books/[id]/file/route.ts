import { createReadStream } from 'fs';
import { Readable } from 'stream';
import { NextResponse } from 'next/server';
import { ApiError, withAuth } from '@/libs/apiResponse';
import { readRequiredBook, type BookRouteParams } from '@/libs/bookRouteGuards';
import { bookFileService, BookFileServiceError } from '@/services/bookFileService';

export const GET = withAuth<BookRouteParams>(async (request, context) => {
  const { book } = await readRequiredBook(context);
  const formatParam = request.nextUrl.searchParams.get('format');
  const download = request.nextUrl.searchParams.get('download') === '1';
  const payload = await (async () => {
    try {
      return await bookFileService.getBookFilePayload(book, {
        format: formatParam,
        download,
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
  const headers: Record<string, string> = {
    'Content-Type': payload.mimeType,
    'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`,
  };
  if (payload.size !== undefined) headers['Content-Length'] = String(payload.size);

  if (payload.kind === 'file' || payload.kind === 'stream') {
    const stream = payload.kind === 'file' ? createReadStream(payload.filePath) : payload.stream;
    const body = Readable.toWeb(stream) as ReadableStream<Uint8Array>;
    return new NextResponse(body, { headers });
  }

  const body = payload.content.buffer.slice(
    payload.content.byteOffset,
    payload.content.byteOffset + payload.content.byteLength,
  ) as ArrayBuffer;
  return new NextResponse(body, {
    headers,
  });
}, { logLabel: 'Book file error' });
