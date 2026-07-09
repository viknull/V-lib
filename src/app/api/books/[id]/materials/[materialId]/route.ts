import { NextResponse } from 'next/server';
import { withAuth } from '@/libs/apiResponse';
import { readRequiredBookMaterial, type BookMaterialRouteParams } from '@/libs/bookRouteGuards';
import { materialService } from '@/services/materialService';

export const GET = withAuth<BookMaterialRouteParams>(async (_request, context) => {
  const { material } = await readRequiredBookMaterial(context);
  return NextResponse.json({ material });
}, { logLabel: 'GET material error' });

export const PATCH = withAuth<BookMaterialRouteParams>(async (request, context) => {
  const { materialId } = await readRequiredBookMaterial(context);
  const body = await request.json();
  const { title, description, url, sectionIndex, pageNumber, progressPercent, locationCfi, sortOrder } = body;

  const updated = materialService.update(materialId, {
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
}, { logLabel: 'PATCH material error' });

export const DELETE = withAuth<BookMaterialRouteParams>(async (_request, context) => {
  const { materialId } = await readRequiredBookMaterial(context);
  await materialService.delete(materialId);
  return NextResponse.json({ success: true });
}, { logLabel: 'DELETE material error' });
