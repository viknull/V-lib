import { NextRequest, NextResponse } from 'next/server';
import { internalError, jsonError, parsePositiveInt } from '@/libs/apiResponse';
import { requireAuth } from '@/libs/requireAuth';
import { bookDetailsService } from '@/services/bookDetailsService';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id } = await params;
    const bookId = parsePositiveInt(id);
    if (!bookId) return jsonError('Invalid book ID');

    return NextResponse.json(bookDetailsService.getDetails(bookId));
  } catch (error) {
    console.error('Book details API error:', error);
    return internalError();
  }
}
