import { NextResponse } from 'next/server';
import { ApiError, withAuth } from '@/libs/apiResponse';
import { readRequiredBook, type BookRouteParams } from '@/libs/bookRouteGuards';
import { materialService } from '@/services/materialService';
import { getDataDir } from '@/utils/fileUtils';
import { join } from 'path';
import { mkdir, writeFile } from 'fs/promises';
import { MaterialType } from '@/types';

const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB

export const GET = withAuth<BookRouteParams>(async (_request, context) => {
  const { bookId } = await readRequiredBook(context);
  const materials = materialService.getByBookId(bookId);
  return NextResponse.json({ materials });
}, { logLabel: 'GET materials error' });

export const POST = withAuth<BookRouteParams>(async (request, context) => {
  const { bookId } = await readRequiredBook(context);
  const contentType = request.headers.get('content-type') ?? '';

  if (contentType.includes('multipart/form-data')) {
    // File upload — check Content-Length before reading
    const contentLength = request.headers.get('content-length');
    if (contentLength && parseInt(contentLength, 10) > MAX_FILE_SIZE) {
      throw new ApiError('File too large (max 50 MB)', 413);
    }

    const formData = await request.formData();
    const file = formData.get('file') as File | null;
    if (!file) throw new ApiError('No file provided', 400);

    if (file.size > MAX_FILE_SIZE) {
      throw new ApiError('File too large (max 50 MB)', 413);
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
      userId: context.auth.userId,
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
      const dir = join(/*turbopackIgnore: true*/ getDataDir(), 'materials', String(bookId));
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
      throw new ApiError('Failed to save file', 500);
    }
  }

  // JSON — link type
  const body = await request.json();
  const { type, title, description, url, sectionIndex, pageNumber, progressPercent, locationCfi } = body;

  if (!type || !title) {
    throw new ApiError('type and title are required', 400);
  }
  if (type === 'link' && !url) {
    throw new ApiError('url is required for link type', 400);
  }

  const material = materialService.create({
    bookId,
    userId: context.auth.userId,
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
}, { logLabel: 'POST materials error' });
