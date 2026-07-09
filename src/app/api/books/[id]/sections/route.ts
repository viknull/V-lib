import { NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { ApiError, readRouteParams, withAuth } from '@/libs/apiResponse';

type Params = { id: string };

// GET /api/books/:id/sections
export const GET = withAuth<Params>(async (_request, context) => {
  const { id } = await readRouteParams(context);
  const book = bookService.findByIdOrMd5(id);
  if (!book) {
    throw new ApiError('Book not found', 404);
  }

  const sections = bookService.getSections(book.id!);
  return NextResponse.json({ sections });
}, { logLabel: 'Get sections error' });
