import { NextRequest, NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { bookExportService, type BookExportFormat } from '@/services/bookExportService';
import { requireAuth } from '@/libs/requireAuth';

// GET /api/books/:id/export?format=json|md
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
    const format = new URL(request.url).searchParams.get('format') || 'json';
    if (format !== 'json' && format !== 'md') {
      return NextResponse.json({ error: 'format must be json or md' }, { status: 400 });
    }

    const exported = bookExportService.exportUserNotes(book, auth.userId, format as BookExportFormat);
    return new NextResponse(exported.body, {
      headers: {
        'Content-Type': exported.contentType,
        'Content-Disposition': `attachment; filename="${exported.filename}"`,
      },
    });
  } catch (error) {
    console.error('Export error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
