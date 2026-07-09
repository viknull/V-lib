import { NextResponse } from 'next/server';
import { ApiError, parsePositiveInt, readRouteParams, withAuth } from '@/libs/apiResponse';
import { readingListService } from '@/services/readingListService';

type Params = { bookId: string };

// GET /api/reading-list/:bookId — вернуть статус книги для текущего пользователя
export const GET = withAuth<Params>(async (_request, context) => {
  const { bookId } = await readRouteParams(context);
  const id = parsePositiveInt(bookId);
  if (!id) return NextResponse.json({ status: null });

  return NextResponse.json({ status: readingListService.findStatus(context.auth.userId, id) });
}, { logLabel: 'reading-list GET/:bookId error' });

// DELETE /api/reading-list/:bookId — удалить книгу из закладок
export const DELETE = withAuth<Params>(async (_request, context) => {
  const { bookId } = await readRouteParams(context);
  const id = parsePositiveInt(bookId);
  if (!id) throw new ApiError('Invalid bookId', 400);

  readingListService.remove(context.auth.userId, id);

  return NextResponse.json({ success: true });
}, { logLabel: 'reading-list DELETE/:bookId error' });
