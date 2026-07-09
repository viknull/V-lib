import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { bookService } from '@/services/bookService';
import { bookNoteService } from '@/services/bookNoteService';

type Params = { params: Promise<{ id: string; annotationId: string }> };

function parseAnnotationId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export async function PUT(request: NextRequest, { params }: Params) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id, annotationId } = await params;
    const book = bookService.findByIdOrMd5(id);
    if (!book?.id) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    const parsedAnnotationId = parseAnnotationId(annotationId);
    if (parsedAnnotationId == null) {
      return NextResponse.json({ error: 'Invalid annotation id' }, { status: 400 });
    }

    const body = await request.json();
    if (!['note', 'style', 'color'].some((key) => key in body)) {
      return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });
    }

    if (!bookNoteService.updateAnnotation(auth.userId, book.id, parsedAnnotationId, {
      note: body.note,
      style: body.style,
      color: body.color,
    })) {
      return NextResponse.json({ error: 'Annotation not found' }, { status: 404 });
    }

    const annotation = bookNoteService.getAnnotation(auth.userId, book.id, parsedAnnotationId);
    return NextResponse.json({ success: true, annotation });
  } catch (error) {
    console.error('Update annotation error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: Params) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id, annotationId } = await params;
    const book = bookService.findByIdOrMd5(id);
    if (!book?.id) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    const parsedAnnotationId = parseAnnotationId(annotationId);
    if (parsedAnnotationId == null) {
      return NextResponse.json({ error: 'Invalid annotation id' }, { status: 400 });
    }

    if (!bookNoteService.deleteAnnotation(auth.userId, book.id, parsedAnnotationId)) {
      return NextResponse.json({ error: 'Annotation not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Delete annotation error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
