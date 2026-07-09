import { NextResponse } from 'next/server';
import { ApiError, withAdmin, withAuth } from '@/libs/apiResponse';
import { libraryService } from '@/services/libraryService';

export const GET = withAuth(() => {
  return NextResponse.json({ libraries: libraryService.findAll() });
}, { logLabel: 'Libraries GET error:' });

export const POST = withAdmin(async (req) => {
  const body = await req.json();
  try {
    return NextResponse.json({ library: libraryService.create(body) }, { status: 201 });
  } catch (e: any) {
    if (e?.message === 'name and slug are required') {
      throw new ApiError(e.message, 400);
    }
    if (e?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      throw new ApiError('Slug already exists', 409);
    }
    throw e;
  }
}, { logLabel: 'Libraries POST error:' });
