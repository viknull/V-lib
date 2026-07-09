import { NextResponse } from 'next/server';
import { ApiError, withAdmin, withAuth } from '@/libs/apiResponse';
import { categoryService, CategoryValidationError } from '@/services/categoryService';

// GET /api/categories?libraryId=1&tree=true
export const GET = withAuth((req) => {
  const { searchParams } = new URL(req.url);
  const libraryId = searchParams.get('libraryId');
  const asTree = searchParams.get('tree') !== 'false';

  if (!libraryId) {
    throw new ApiError('libraryId required', 400);
  }
  const libraryIdNumber = Number(libraryId);
  if (!Number.isFinite(libraryIdNumber) || libraryIdNumber <= 0) {
    throw new ApiError('Invalid libraryId', 400);
  }

  return NextResponse.json({
    categories: categoryService.findByLibrary(libraryIdNumber, asTree),
  });
}, { logLabel: 'Categories GET error:' });

// POST /api/categories — создать категорию
export const POST = withAdmin(async (req) => {
  const body = await req.json();
  try {
    return NextResponse.json({ category: categoryService.create(body) }, { status: 201 });
  } catch (e: any) {
    if (e instanceof CategoryValidationError) {
      throw new ApiError(e.message, 400);
    }
    if (e?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      throw new ApiError('Slug already exists in this library', 409);
    }
    throw e;
  }
}, { logLabel: 'Categories POST error:' });
