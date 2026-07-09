import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { adminJobService } from '@/services/adminJobService';
import type { AdminJobKind } from '@/types/admin';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const kind = req.nextUrl.searchParams.get('kind') as AdminJobKind | null;
  const limit = Number(req.nextUrl.searchParams.get('limit')) || 20;
  const jobs = adminJobService.listJobs(kind || undefined, limit);

  return NextResponse.json({ jobs });
}
