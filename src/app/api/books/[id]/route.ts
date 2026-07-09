import { NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { ApiError, readRouteParams, withAuth } from '@/libs/apiResponse';
import { materialService } from '@/services/materialService';
import { unlink } from 'fs/promises';
import { join } from 'path';

type Params = { id: string };

export const GET = withAuth<Params>(async (_request, context) => {
  const { id } = await readRouteParams(context);
  const book = bookService.findByIdOrMd5(id);
  if (!book) {
    throw new ApiError('Book not found', 404);
  }

  return NextResponse.json({ book });
}, { logLabel: 'Book detail error' });

export const PATCH = withAuth<Params>(async (request, context) => {
  const { id } = await readRouteParams(context);
  const existing = bookService.findByIdOrMd5(id);
  if (!existing) {
    throw new ApiError('Book not found', 404);
  }
  const bookId = existing.id!;

  const body = await request.json();
  const { categoryIds, ...updates } = body;

  const updated = bookService.update(bookId, updates);
  if (!updated) {
    throw new ApiError('Book not found', 404);
  }

  if (Array.isArray(categoryIds)) {
    bookService.replaceBookCategories(bookId, categoryIds as number[]);
  }

  return NextResponse.json({ book: updated });
}, { logLabel: 'Update book error' });

export const DELETE = withAuth<Params>(async (request, context) => {
  const { id } = await readRouteParams(context);
  const book = bookService.findByIdOrMd5(id);
  if (!book) {
    throw new ApiError('Book not found', 404);
  }
  const bookId = book.id!;

  const hard = new URL(request.url).searchParams.get('hard') === 'true';
  const success = bookService.delete(bookId, hard);
  if (!success) {
    throw new ApiError('Book not found', 404);
  }

  if (hard) {
    await materialService.deleteByBookId(bookId);
    if (book.primaryFilePath) await unlink(book.primaryFilePath).catch(() => {});
    if (book.coverPath) {
      const coverFile = join(process.cwd(), 'data', 'covers', `${book.id}.jpg`);
      await unlink(coverFile).catch(() => {});
    }
  }

  return NextResponse.json({ success: true });
}, { logLabel: 'Delete book error' });
