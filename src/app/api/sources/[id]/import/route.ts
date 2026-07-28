import { NextResponse } from 'next/server';
import { ApiError, readRouteParams, withAdmin } from '@/libs/apiResponse';
import { sourceService } from '@/services/sourceService';
import { importService } from '@/services/importService';

type Params = { id: string };

function normalizeList(value: unknown, transform: (item: string) => string): string[] | undefined {
  if (value == null) return undefined;
  if (!Array.isArray(value)) throw new ApiError('Filter must be an array of strings', 400);
  const result = [...new Set(value.map((item) => {
    if (typeof item !== 'string') throw new ApiError('Filter must contain only strings', 400);
    return transform(item.trim());
  }).filter(Boolean))];
  return result.length > 0 ? result : undefined;
}

/**
 * POST /api/sources/:id/import
 * Start import from this source.
 * Body (optional): { force?: boolean, limit?: number, languages?: string[], formats?: string[] }
 */
export const POST = withAdmin<Params>(async (req, context) => {
  const { id } = await readRouteParams(context);
  const sourceId = Number(id);
  const source = sourceService.findById(sourceId);
  if (!source) throw new ApiError('Source not found', 404);

  let body: any = {};
  try { body = await req.json(); } catch { /* no body is fine */ }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError('Request body must be an object', 400);
  }

  const rawLimit = body.limit;
  const limit = rawLimit == null || rawLimit === ''
    ? undefined
    : Number(rawLimit);
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit <= 0 || limit > 10_000_000)) {
    throw new ApiError('limit must be a positive integer no greater than 10000000', 400);
  }
  if (body.force != null && typeof body.force !== 'boolean') {
    throw new ApiError('force must be a boolean', 400);
  }

  const started = importService.startImport(sourceId, {
    incremental: !body.force,
    limit,
    languages: normalizeList(body.languages, (item) => item.toLowerCase()),
    formats: normalizeList(body.formats, (item) => item.toUpperCase()),
  });

  if (started.conflict) {
    return NextResponse.json(
      { error: 'Another catalog write job is already running', job: started.job },
      { status: 409 },
    );
  }

  return NextResponse.json({ job: started.job }, { status: 202 });
}, { logLabel: 'Source import API error' });

/**
 * DELETE /api/sources/:id/import
 * Cancel a running import for this source.
 */
export const DELETE = withAdmin<Params>(async (_req, context) => {
  const { id } = await readRouteParams(context);
  const sourceId = Number(id);

  const cancelled = importService.cancelImport(sourceId);
  if (!cancelled) {
    throw new ApiError('No running import for this source', 404);
  }

  return NextResponse.json({ ok: true, message: 'Cancellation requested' });
}, { logLabel: 'Source import cancel API error' });
