import { NextResponse } from 'next/server';
import { withAdmin } from '@/libs/apiResponse';
import { adminJobService } from '@/services/adminJobService';
import type { AdminJobKind } from '@/types/admin';

export const GET = withAdmin((req) => {
  const kind = req.nextUrl.searchParams.get('kind') as AdminJobKind | null;
  const limit = Number(req.nextUrl.searchParams.get('limit')) || 20;
  const jobs = adminJobService.listJobs(kind || undefined, limit);

  return NextResponse.json({ jobs });
}, { logLabel: 'Admin jobs API error' });
