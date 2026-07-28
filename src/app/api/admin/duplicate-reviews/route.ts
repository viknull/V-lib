import { NextResponse } from 'next/server';
import { ApiError, parseBoundedInt, withAdmin } from '@/libs/apiResponse';
import { duplicateReviewService, DuplicateReviewError } from '@/services/duplicateReviewService';
import { duplicateReviewAutoApplyJobService } from '@/services/duplicateReviewAutoApplyJobService';
import type { DuplicateReviewStatus } from '@/types/duplicateReview';
import type { DuplicateReviewAutoApplyScope } from '@/types/admin';

const VALID_STATUSES = new Set<DuplicateReviewStatus>([
  'auto_ready', 'review', 'blocked', 'rejected', 'applied', 'stale',
]);

function rethrowReviewError(error: unknown): never {
  if (error instanceof DuplicateReviewError) throw new ApiError(error.message, error.status);
  throw error;
}

export const GET = withAdmin((request) => {
  try {
    const statusParam = request.nextUrl.searchParams.get('status') || 'open';
    if (statusParam !== 'open' && statusParam !== 'all' && !VALID_STATUSES.has(statusParam as DuplicateReviewStatus)) {
      throw new ApiError('Unknown duplicate review status', 400);
    }
    const limit = parseBoundedInt(request.nextUrl.searchParams.get('limit'), 30, 1, 100);
    const offset = parseBoundedInt(request.nextUrl.searchParams.get('offset'), 0, 0, 1_000_000);
    return NextResponse.json(duplicateReviewService.listCandidates({
      status: statusParam as 'open' | DuplicateReviewStatus | 'all', limit, offset,
    }));
  } catch (error) {
    return rethrowReviewError(error);
  }
}, { logLabel: 'Duplicate review queue GET error' });

export const POST = withAdmin(async (request, context) => {
  try {
    let body: { action?: unknown; limit?: unknown } = {};
    try { body = await request.json(); } catch { throw new ApiError('Invalid JSON body', 400); }
    const action = String(body.action || '');

    if (action === 'refresh') {
      return NextResponse.json(duplicateReviewService.refreshQueue());
    }
    if (action === 'apply_auto' || action === 'start_auto_job' || action === 'start_confident_job') {
      const limit = body.limit == null ? undefined : Number(body.limit);
      if (limit != null && (!Number.isSafeInteger(limit) || limit < 1 || limit > 500)) {
        throw new ApiError('limit must be an integer from 1 to 500 when specified', 400);
      }
      const scope: DuplicateReviewAutoApplyScope = action === 'start_confident_job' ? 'confident' : 'safe';
      const job = duplicateReviewAutoApplyJobService.start(context.auth.userId, limit, scope);
      return NextResponse.json({ job }, { status: 202 });
    }
    throw new ApiError('Unknown duplicate review action', 400);
  } catch (error) {
    return rethrowReviewError(error);
  }
}, { logLabel: 'Duplicate review queue POST error' });
