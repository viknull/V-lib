import { NextResponse } from 'next/server';
import { ApiError, readRouteParams, withAuth } from '@/libs/apiResponse';
import { bookService } from '@/services/bookService';
import { bookNoteService } from '@/services/bookNoteService';

type Params = { id: string; annotationId: string };

function parseAnnotationId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export const PUT = withAuth<Params>(async (request, context) => {
  const { id, annotationId } = await readRouteParams(context);
  const book = bookService.findByIdOrMd5(id);
  if (!book?.id) {
    throw new ApiError('Book not found', 404);
  }

  const parsedAnnotationId = parseAnnotationId(annotationId);
  if (parsedAnnotationId == null) {
    throw new ApiError('Invalid annotation id', 400);
  }

  const body = await request.json();
  if (!['note', 'style', 'color'].some((key) => key in body)) {
    throw new ApiError('Nothing to update', 400);
  }

  if (!bookNoteService.updateAnnotation(context.auth.userId, book.id, parsedAnnotationId, {
    note: body.note,
    style: body.style,
    color: body.color,
  })) {
    throw new ApiError('Annotation not found', 404);
  }

  const annotation = bookNoteService.getAnnotation(context.auth.userId, book.id, parsedAnnotationId);
  return NextResponse.json({ success: true, annotation });
}, { logLabel: 'Update annotation error' });

export const DELETE = withAuth<Params>(async (_request, context) => {
  const { id, annotationId } = await readRouteParams(context);
  const book = bookService.findByIdOrMd5(id);
  if (!book?.id) {
    throw new ApiError('Book not found', 404);
  }

  const parsedAnnotationId = parseAnnotationId(annotationId);
  if (parsedAnnotationId == null) {
    throw new ApiError('Invalid annotation id', 400);
  }

  if (!bookNoteService.deleteAnnotation(context.auth.userId, book.id, parsedAnnotationId)) {
    throw new ApiError('Annotation not found', 404);
  }

  return NextResponse.json({ success: true });
}, { logLabel: 'Delete annotation error' });
