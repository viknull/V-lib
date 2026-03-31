import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { bookService } from '@/services/bookService';
import { materialService } from '@/services/materialService';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; materialId: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id, materialId } = await params;
    const book = bookService.findByIdOrMd5(id);
    if (!book) return NextResponse.json({ error: 'Book not found' }, { status: 404 });

    const material = materialService.getById(Number(materialId));
    if (!material || material.bookId !== book.id!) {
      return NextResponse.json({ error: 'Material not found' }, { status: 404 });
    }

    return NextResponse.json({ material });
  } catch (error) {
    console.error('GET material error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; materialId: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id, materialId } = await params;
    const book = bookService.findByIdOrMd5(id);
    if (!book) return NextResponse.json({ error: 'Book not found' }, { status: 404 });

    const existing = materialService.getById(Number(materialId));
    if (!existing || existing.bookId !== book.id!) {
      return NextResponse.json({ error: 'Material not found' }, { status: 404 });
    }

    const body = await request.json();
    const { title, description, url, sectionIndex, pageNumber, progressPercent, locationCfi, sortOrder } = body;

    const updated = materialService.update(Number(materialId), {
      ...(title !== undefined && { title }),
      ...(description !== undefined && { description }),
      ...(url !== undefined && { url }),
      ...(sectionIndex !== undefined && { sectionIndex }),
      ...(pageNumber !== undefined && { pageNumber }),
      ...(progressPercent !== undefined && { progressPercent }),
      ...(locationCfi !== undefined && { locationCfi }),
      ...(sortOrder !== undefined && { sortOrder }),
    });

    return NextResponse.json({ material: updated });
  } catch (error) {
    console.error('PATCH material error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; materialId: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id, materialId } = await params;
    const book = bookService.findByIdOrMd5(id);
    if (!book) return NextResponse.json({ error: 'Book not found' }, { status: 404 });

    const existing = materialService.getById(Number(materialId));
    if (!existing || existing.bookId !== book.id!) {
      return NextResponse.json({ error: 'Material not found' }, { status: 404 });
    }

    await materialService.delete(Number(materialId));
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('DELETE material error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
