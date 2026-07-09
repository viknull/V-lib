import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { bookCoverVariantService } from '@/services/bookCoverVariantService';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id } = await params;
    const bookId = parseInt(id, 10);
    if (isNaN(bookId)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

    return NextResponse.json({ variants: await bookCoverVariantService.listVariants(bookId) });
  } catch (error) {
    console.error('[covers-list] error:', error);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
