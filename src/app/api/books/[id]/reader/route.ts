import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { bookService } from '@/services/bookService';
import { materialService } from '@/services/materialService';
import { progressService } from '@/services/progressService';
import { formatServerTiming } from '@/libs/serverTiming';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const t0 = performance.now();
  try {
    const authStart = performance.now();
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;
    const authMs = performance.now() - authStart;

    const { id } = await params;
    const dbStart = performance.now();
    const book = bookService.findByIdOrMd5(id);
    if (!book) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    const bookId = book.id!;
    const [materials, progress] = [
      materialService.getByBookId(bookId),
      progressService.getProgress(auth.userId, bookId),
    ];
    const dbMs = performance.now() - dbStart;

    const response = NextResponse.json({
      book,
      materials,
      progress: progress
        ? {
            locationCfi: progress.locationCfi,
            sectionId: progress.sectionId,
            sectionIndex: progress.sectionIndex,
            sectionHref: progress.sectionHref,
            fraction: progress.fraction,
            scrollPosition: progress.scrollPosition,
            isCompleted: progress.isCompleted,
          }
        : null,
    });
    response.headers.set('Server-Timing', formatServerTiming([
      { name: 'auth', duration: authMs },
      { name: 'db', duration: dbMs },
      { name: 'total', duration: performance.now() - t0 },
    ]));
    return response;
  } catch (error) {
    console.error('Reader bootstrap error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
