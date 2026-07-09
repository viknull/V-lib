import { NextResponse } from 'next/server';
import { ApiError, readRouteParams, withAdmin, withAuth } from '@/libs/apiResponse';
import { libraryService } from '@/services/libraryService';

type Params = { slug: string };

export const GET = withAuth<Params>(async (_req, context) => {
  const { slug } = await readRouteParams(context);
  const library = libraryService.findBySlug(slug);
  if (!library) throw new ApiError('Not found', 404);

  return NextResponse.json({ library });
}, { logLabel: 'Library GET error:' });

export const PATCH = withAdmin<Params>(async (req, context) => {
  const { slug } = await readRouteParams(context);
  const body = await req.json();
  if (!['name', 'slug', 'description', 'icon', 'sortOrder'].some((key) => key in body)) {
    throw new ApiError('Nothing to update', 400);
  }

  try {
    const updated = libraryService.updateBySlug(slug, body);
    if (!updated) throw new ApiError('Not found', 404);
    return NextResponse.json({ library: updated });
  } catch (e: any) {
    if (e?.message === 'name and slug are required' || e?.message === 'name is required' || e?.message === 'slug is required') {
      throw new ApiError(e.message, 400);
    }
    if (e?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      throw new ApiError('Slug already exists', 409);
    }
    throw e;
  }
}, { logLabel: 'Library PATCH error:' });

export const DELETE = withAdmin<Params>(async (_req, context) => {
  const { slug } = await readRouteParams(context);
  if (!libraryService.deleteBySlug(slug)) {
    throw new ApiError('Not found', 404);
  }

  return NextResponse.json({ ok: true });
}, { logLabel: 'Library DELETE error:' });
