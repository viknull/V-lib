import { NextResponse } from 'next/server';
import { ApiError, readRouteParams, withAuth } from '@/libs/apiResponse';
import { bookService } from '@/services/bookService';
import { bookExportService, type BookExportFormat } from '@/services/bookExportService';

type Params = { id: string };

// GET /api/books/:id/export?format=json|md
export const GET = withAuth<Params>(async (request, context) => {
  const { id } = await readRouteParams(context);
  const book = bookService.findByIdOrMd5(id);
  if (!book) {
    throw new ApiError('Book not found', 404);
  }

  const format = new URL(request.url).searchParams.get('format') || 'json';
  if (format !== 'json' && format !== 'md') {
    throw new ApiError('format must be json or md', 400);
  }

  const exported = bookExportService.exportUserNotes(book, context.auth.userId, format as BookExportFormat);
  return new NextResponse(exported.body, {
    headers: {
      'Content-Type': exported.contentType,
      'Content-Disposition': `attachment; filename="${exported.filename}"`,
    },
  });
}, { logLabel: 'Export error' });
