import { NextRequest, NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { bookFileService, BookFileServiceError } from '@/services/bookFileService';
import { requireAuth } from '@/libs/requireAuth';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id } = await params;
    const book = bookService.findByIdOrMd5(id);
    if (!book) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    const formatParam = request.nextUrl.searchParams.get('format');
    const payload = await bookFileService.getBookFilePayload(book, {
      format: formatParam,
      download: request.nextUrl.searchParams.get('download') === '1',
    });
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
  } catch (error) {
    if (error instanceof BookFileServiceError) {
      return NextResponse.json(
        { error: error.message, ...(error.detail ? { detail: error.detail } : {}) },
        { status: error.status },
      );
    }
    console.error('Book file error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
