import { NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { ApiError, readRouteParams, withAuth } from '@/libs/apiResponse';

type Params = { id: string; sectionIndex: string };

// GET /api/books/:id/sections/:sectionIndex/content
export const GET = withAuth<Params>(async (_request, context) => {
  const { id, sectionIndex } = await readRouteParams(context);
  const index = parseInt(sectionIndex, 10);
  if (isNaN(index)) {
    throw new ApiError('Invalid section index', 400);
  }

  const book = bookService.findByIdOrMd5(id);
  if (!book) {
    throw new ApiError('Book not found', 404);
  }
  const bookId = book.id!;

  const sections = bookService.getSections(bookId);
  const currentSection = sections.find(s => s.index === index);

  if (!currentSection) {
    throw new ApiError('Section not found', 404);
  }

  return NextResponse.json({
    section: {
      index,
      title: currentSection.title,
      href: currentSection.href,
      cfi: currentSection.cfi,
      size: currentSection.size,
    },
  });
}, { logLabel: 'Get section error' });
