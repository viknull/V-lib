import { NextResponse } from 'next/server';
import { ApiError, withAdmin } from '@/libs/apiResponse';
import { sourceService } from '@/services/sourceService';
import type { SourceType } from '@/types/library';

/**
 * GET /api/sources
 * List all sources. Optional ?type=filesystem|inpx|flib|libgen|catalog_db
 */
export const GET = withAdmin((req) => {
  const type = req.nextUrl.searchParams.get('type') as SourceType | null;
  const sources = sourceService.findAll(type || undefined);
  return NextResponse.json({ sources });
}, { logLabel: 'Sources GET error:' });

/**
 * POST /api/sources
 * Create a new source. Body: { type, name, config }
 */
export const POST = withAdmin(async (req) => {
  const body = await req.json();
  const { type, name, config } = body;

  if (!type || !name || !config) {
    throw new ApiError('type, name, and config are required', 400);
  }

  const validTypes: SourceType[] = ['filesystem', 'inpx', 'flib', 'libgen', 'catalog_db'];
  if (!validTypes.includes(type)) {
    throw new ApiError(`Invalid type. Must be one of: ${validTypes.join(', ')}`, 400);
  }

  const result = sourceService.create(type, name, config);
  if (result.errors) {
    throw new ApiError(result.errors.join('; '), 400);
  }

  return NextResponse.json({ source: result.source }, { status: 201 });
}, { logLabel: 'Sources POST error:' });
