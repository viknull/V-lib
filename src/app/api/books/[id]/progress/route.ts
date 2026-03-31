import { NextRequest, NextResponse } from 'next/server';
import { progressService } from '@/services/progressService';
import { bookService } from '@/services/bookService';
import { requireAuth } from '@/libs/requireAuth';

export async function POST(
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
    const bookId = book.id!;

    const body = await request.json();
    progressService.saveProgress({
      userId: auth.userId,
      bookId,
      locationCfi: body.cfi,
      sectionId: body.sectionId,
      sectionIndex: body.sectionIndex,
      sectionHref: body.sectionHref,
      fraction: body.fraction,
      scrollPosition: body.scrollPosition,
      isCompleted: body.isCompleted,
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Save progress error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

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
    const bookId = book.id!;

    const progress = progressService.getProgress(auth.userId, bookId);

    if (!progress) {
      return NextResponse.json({ progress: null });
    }

    return NextResponse.json({
      progress: {
        locationCfi: progress.locationCfi,
        sectionId: progress.sectionId,
        sectionIndex: progress.sectionIndex,
        sectionHref: progress.sectionHref,
        fraction: progress.fraction,
        scrollPosition: progress.scrollPosition,
        isCompleted: progress.isCompleted,
      },
    });
  } catch (error) {
    console.error('Get progress error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
