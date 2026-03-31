import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { bookService } from '@/services/bookService';
import { materialService } from '@/services/materialService';
import { getDataDir } from '@/utils/fileUtils';
import { join, resolve, sep } from 'path';
import { mkdir, writeFile } from 'fs/promises';
import { MaterialType } from '@/types';

const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id } = await params;
    const book = bookService.findByIdOrMd5(id);
    if (!book) return NextResponse.json({ error: 'Book not found' }, { status: 404 });

    const materials = materialService.getByBookId(book.id!);
    return NextResponse.json({ materials });
  } catch (error) {
    console.error('GET materials error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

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

    const bookId = book.id!;
    const contentType = request.headers.get('content-type') ?? '';

    if (contentType.includes('multipart/form-data')) {
      // File upload — check Content-Length before reading
      const contentLength = request.headers.get('content-length');
      if (contentLength && parseInt(contentLength) > MAX_FILE_SIZE) {
        return NextResponse.json({ error: 'File too large (max 50 MB)' }, { status: 413 });
      }

      const formData = await request.formData();
      const file = formData.get('file') as File | null;
      if (!file) return NextResponse.json({ error: 'No file provided' }, { status: 400 });

      if (file.size > MAX_FILE_SIZE) {
        return NextResponse.json({ error: 'File too large (max 50 MB)' }, { status: 413 });
      }

      const type = (formData.get('type') as MaterialType | null) ?? 'file';
      const title = (formData.get('title') as string | null) || file.name;
      const description = formData.get('description') as string | null;
      const sectionIndex = formData.get('sectionIndex') ? Number(formData.get('sectionIndex')) : null;
      const pageNumber = formData.get('pageNumber') ? Number(formData.get('pageNumber')) : null;
      const progressPercent = formData.get('progressPercent') ? Number(formData.get('progressPercent')) : null;
      const locationCfi = formData.get('locationCfi') as string | null;

      // Create DB record first (without file_path)
      const material = materialService.create({
        bookId,
        userId: auth.userId,
        type,
        title,
        description: description ?? undefined,
        sectionIndex,
        pageNumber,
        progressPercent,
        locationCfi,
      });

      try {
        // Save file to disk
        const sanitized = file.name.replace(/[<>:"/\\|?*]/g, '_');
        const filename = `${Date.now()}_${sanitized}`;
        const dir = join(getDataDir(), 'materials', String(bookId));
        await mkdir(dir, { recursive: true });
        const filePath = join(dir, filename);
        const buffer = Buffer.from(await file.arrayBuffer());
        await writeFile(filePath, buffer);

        // Update record with file info
        const updated = materialService.update(material.id, {
          filePath,
          fileSize: file.size,
          mimeType: file.type || 'application/octet-stream',
          originalFilename: file.name,
        });

        return NextResponse.json({ material: updated }, { status: 201 });
      } catch (err) {
        // Rollback DB record on file error
        await materialService.delete(material.id);
        console.error('File save error:', err);
        return NextResponse.json({ error: 'Failed to save file' }, { status: 500 });
      }
    } else {
      // JSON — link type
      const body = await request.json();
      const { type, title, description, url, sectionIndex, pageNumber, progressPercent, locationCfi } = body;

      if (!type || !title) {
        return NextResponse.json({ error: 'type and title are required' }, { status: 400 });
      }
      if (type === 'link' && !url) {
        return NextResponse.json({ error: 'url is required for link type' }, { status: 400 });
      }

      const material = materialService.create({
        bookId,
        userId: auth.userId,
        type,
        title,
        description,
        url,
        sectionIndex: sectionIndex ?? null,
        pageNumber: pageNumber ?? null,
        progressPercent: progressPercent ?? null,
        locationCfi: locationCfi ?? null,
      });

      return NextResponse.json({ material }, { status: 201 });
    }
  } catch (error) {
    console.error('POST materials error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
