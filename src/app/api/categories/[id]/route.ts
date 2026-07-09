import { NextResponse } from 'next/server';
import { ApiError, readRouteParams, withAdmin } from '@/libs/apiResponse';
import { categoryService, CategoryValidationError } from '@/services/categoryService';

type Params = { id: string };

export const DELETE = withAdmin<Params>(async (_req, context) => {
  const { id } = await readRouteParams(context);
  const catId = parseInt(id, 10);
  if (isNaN(catId)) throw new ApiError('Invalid id', 400);

  if (!categoryService.delete(catId)) {
    throw new ApiError('Not found', 404);
  }

  return NextResponse.json({ ok: true });
}, { logLabel: 'Category DELETE error:' });

export const PATCH = withAdmin<Params>(async (req, context) => {
  const { id } = await readRouteParams(context);
  const catId = parseInt(id, 10);
  if (isNaN(catId)) throw new ApiError('Invalid id', 400);

  const body = await req.json();
  if (!['name', 'slug', 'description', 'sortOrder', 'parentId'].some((key) => key in body)) {
    throw new ApiError('Nothing to update', 400);
  }

  try {
    const updated = categoryService.update(catId, body);
    if (!updated) throw new ApiError('Not found', 404);
    return NextResponse.json({ category: updated });
  } catch (e: any) {
    if (e instanceof CategoryValidationError) {
      throw new ApiError(e.message, 400);
    }
    if (e?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      throw new ApiError('Slug already exists in this library', 409);
    }
    throw e;
  }
}, { logLabel: 'Category PATCH error:' });
