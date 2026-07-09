import { NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { bookNoteService, BookNoteValidationError } from '@/services/bookNoteService';
import { ApiError, readRouteParams, withAuth } from '@/libs/apiResponse';

type Params = { id: string };

function rethrowAnnotationError(error: unknown): never {
  if (error instanceof BookNoteValidationError) {
    throw new ApiError(error.message, 400);
  }
  throw error;
}

// GET /api/books/:id/annotations
export const GET = withAuth<Params>(async (_request, context) => {
  const { id } = await readRouteParams(context);
  const book = bookService.findByIdOrMd5(id);
  if (!book) {
    throw new ApiError('Book not found', 404);
  }
  const bookId = book.id!;

  return NextResponse.json({ annotations: bookNoteService.listAnnotations(context.auth.userId, bookId) });
}, { logLabel: 'Get annotations error' });

// POST /api/books/:id/annotations
export const POST = withAuth<Params>(async (request, context) => {
  const { id } = await readRouteParams(context);
  const book = bookService.findByIdOrMd5(id);
  if (!book) {
    throw new ApiError('Book not found', 404);
  }
  const bookId = book.id!;

  const body = await request.json();
  try {
    const annotation = bookNoteService.createAnnotation({
      userId: context.auth.userId,
      bookId,
      type: body.type,
      locationCfi: body.locationCfi,
      sectionId: body.sectionId ?? null,
      text: body.text ?? null,
      note: body.note ?? null,
      style: body.style ?? null,
      color: body.color ?? null,
    });
    return NextResponse.json({ annotation }, { status: 201 });
  } catch (error) {
    rethrowAnnotationError(error);
  }
}, { logLabel: 'Create annotation error' });
