import { NextResponse } from 'next/server';
import { ApiError, readRouteParams, withAdmin } from '@/libs/apiResponse';
import { sourceService } from '@/services/sourceService';

type Params = { id: string };

/**
 * GET /api/sources/:id
 */
export const GET = withAdmin<Params>(async (_req, context) => {
  const { id } = await readRouteParams(context);
  const source = sourceService.findById(Number(id));
  if (!source) throw new ApiError('Source not found', 404);
  return NextResponse.json({ source });
}, { logLabel: 'Source GET error:' });

/**
 * PATCH /api/sources/:id
 * Update source name, config, or status.
 */
export const PATCH = withAdmin<Params>(async (req, context) => {
  const { id } = await readRouteParams(context);
  const body = await req.json();
  const { name, config, status } = body;

  try {
    const updated = sourceService.update(Number(id), { name, config, status });
    if (!updated) throw new ApiError('Source not found', 404);
    return NextResponse.json({ source: updated });
  } catch (e: any) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(e.message, 400);
  }
}, { logLabel: 'Source PATCH error:' });

/**
 * DELETE /api/sources/:id
 */
export const DELETE = withAdmin<Params>(async (_req, context) => {
  const { id } = await readRouteParams(context);
  const deleted = sourceService.delete(Number(id));
  if (!deleted) throw new ApiError('Source not found', 404);
  return NextResponse.json({ ok: true });
}, { logLabel: 'Source DELETE error:' });
