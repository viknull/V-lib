import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { bookService } from '@/services/bookService';
import { materialService } from '@/services/materialService';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id } = await params;
    const book = bookService.findByIdOrMd5(id);
    if (!book) return NextResponse.json({ error: 'Book not found' }, { status: 404 });

    const { ids } = await request.json();
    if (!Array.isArray(ids)) {
      return NextResponse.json({ error: 'ids must be an array' }, { status: 400 });
    }

    materialService.reorder(book.id!, ids);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Reorder materials error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
