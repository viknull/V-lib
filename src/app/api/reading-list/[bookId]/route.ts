import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { readingListService } from '@/services/readingListService';

// GET /api/reading-list/:bookId — вернуть статус книги для текущего пользователя
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ bookId: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { bookId } = await params;
    const id = parseInt(bookId, 10);
    if (isNaN(id)) return NextResponse.json({ status: null });

    return NextResponse.json({ status: readingListService.findStatus(auth.userId, id) });
  } catch (error) {
    console.error('reading-list GET/:bookId error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// DELETE /api/reading-list/:bookId — удалить книгу из закладок
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ bookId: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { bookId } = await params;
    const id = parseInt(bookId, 10);
    if (isNaN(id)) return NextResponse.json({ error: 'Invalid bookId' }, { status: 400 });

    readingListService.remove(auth.userId, id);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('reading-list DELETE/:bookId error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
