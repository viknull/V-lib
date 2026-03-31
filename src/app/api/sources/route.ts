import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { sourceService } from '@/services/sourceService';
import type { SourceType } from '@/types/library';

/**
 * GET /api/sources
 * List all sources. Optional ?type=filesystem|inpx|flib|libgen|catalog_db
 */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const type = req.nextUrl.searchParams.get('type') as SourceType | null;
  const sources = sourceService.findAll(type || undefined);
  return NextResponse.json({ sources });
}

/**
 * POST /api/sources
 * Create a new source. Body: { type, name, config }
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const body = await req.json();
  const { type, name, config } = body;

  if (!type || !name || !config) {
    return NextResponse.json(
      { error: 'type, name, and config are required' },
      { status: 400 },
    );
  }

  const validTypes: SourceType[] = ['filesystem', 'inpx', 'flib', 'libgen', 'catalog_db'];
  if (!validTypes.includes(type)) {
    return NextResponse.json(
      { error: `Invalid type. Must be one of: ${validTypes.join(', ')}` },
      { status: 400 },
    );
  }

  const result = sourceService.create(type, name, config);
  if (result.errors) {
    return NextResponse.json({ error: result.errors.join('; ') }, { status: 400 });
  }

  return NextResponse.json({ source: result.source }, { status: 201 });
}
