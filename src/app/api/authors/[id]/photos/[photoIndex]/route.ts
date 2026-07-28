import { NextResponse } from 'next/server';
import { ApiError, parseBoundedInt, parsePositiveInt, readRouteParams, withAuth } from '@/libs/apiResponse';
import { authorPhotoService } from '@/services/authorPhotoService';

type Params = { id: string; photoIndex: string };

export const GET = withAuth<Params>(async (_request, context) => {
  const { id, photoIndex: rawPhotoIndex } = await readRouteParams(context);
  const authorId = parsePositiveInt(id);
  if (!authorId) throw new ApiError('Invalid author ID', 400);
  if (!/^\d+$/.test(rawPhotoIndex)) throw new ApiError('Invalid photo index', 400);
  const photoIndex = parseBoundedInt(rawPhotoIndex, 0, 0, 39);

  try {
    const photo = await authorPhotoService.read(authorId, photoIndex);
    if (!photo) throw new ApiError('Author photo not found', 404);
    return new NextResponse(new Uint8Array(photo.data), {
      headers: {
        'Content-Type': photo.contentType,
        'Cache-Control': 'private, max-age=86400, stale-while-revalidate=604800',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    console.warn(`[author-photo] Failed to read author ${authorId} photo ${photoIndex}:`, error);
    throw new ApiError('Author photo not available', 404);
  }
}, { logLabel: 'Author photo API error' });
