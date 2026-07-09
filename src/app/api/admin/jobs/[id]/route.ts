import { NextResponse } from 'next/server';
import { ApiError, readRouteParams, withAdmin } from '@/libs/apiResponse';
import { adminJobService } from '@/services/adminJobService';

type Params = { id: string };

export const GET = withAdmin<Params>(async (_req, context) => {
  const { id } = await readRouteParams(context);
  const job = adminJobService.getJob(Number(id));
  if (!job) throw new ApiError('Job not found', 404);

  return NextResponse.json({ job });
}, { logLabel: 'Admin job API error' });

export const DELETE = withAdmin<Params>(async (_req, context) => {
  const { id } = await readRouteParams(context);
  const jobId = Number(id);
  const job = adminJobService.getJob(jobId);
  if (!job) throw new ApiError('Job not found', 404);

  const cancelled = adminJobService.cancelJob(jobId);
  if (!cancelled) {
    throw new ApiError('Job is not running', 409);
  }

  return NextResponse.json({ ok: true });
}, { logLabel: 'Admin job cancel API error' });
