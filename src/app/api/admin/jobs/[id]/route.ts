import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { adminJobService } from '@/services/adminJobService';

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const job = adminJobService.getJob(Number(id));
  if (!job) return NextResponse.json({ error: 'Job not found' }, { status: 404 });

  return NextResponse.json({ job });
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const jobId = Number(id);
  const job = adminJobService.getJob(jobId);
  if (!job) return NextResponse.json({ error: 'Job not found' }, { status: 404 });

  const cancelled = adminJobService.cancelJob(jobId);
  if (!cancelled) {
    return NextResponse.json({ error: 'Job is not running' }, { status: 409 });
  }

  return NextResponse.json({ ok: true });
}
