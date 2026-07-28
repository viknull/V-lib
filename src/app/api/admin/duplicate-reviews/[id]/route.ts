import { NextResponse } from 'next/server';
import { ApiError, parsePositiveInt, readRouteParams, withAdmin } from '@/libs/apiResponse';
import { duplicateReviewService, DuplicateReviewError } from '@/services/duplicateReviewService';

type Params = { id: string };

function rethrowReviewError(error: unknown): never {
  if (error instanceof DuplicateReviewError) throw new ApiError(error.message, error.status);
  throw error;
}

export const GET = withAdmin<Params>(async (_request, context) => {
  try {
    const { id } = await readRouteParams(context);
    const candidateId = parsePositiveInt(id);
    if (!candidateId) throw new ApiError('Invalid conflict id', 400);
    const candidate = duplicateReviewService.getCandidate(candidateId);
    if (!candidate) throw new ApiError('Конфликт не найден', 404);
    return NextResponse.json({ candidate });
  } catch (error) {
    return rethrowReviewError(error);
  }
}, { logLabel: 'Duplicate review detail GET error' });

export const PATCH = withAdmin<Params>(async (request, context) => {
  try {
    const { id } = await readRouteParams(context);
    const candidateId = parsePositiveInt(id);
    if (!candidateId) throw new ApiError('Invalid conflict id', 400);
    let body: {
      action?: unknown;
      inputHash?: unknown;
      keepBookId?: unknown;
      note?: unknown;
      confirmBlocked?: unknown;
    } = {};
    try { body = await request.json(); } catch { throw new ApiError('Invalid JSON body', 400); }

    const action = String(body.action || '');
    const inputHash = String(body.inputHash || '');
    if (!/^[a-f0-9]{64}$/i.test(inputHash)) throw new ApiError('Invalid conflict version', 400);
    const note = typeof body.note === 'string' ? body.note.slice(0, 2_000) : undefined;

    if (action === 'keep_separate') {
      const candidate = duplicateReviewService.rejectCandidate(candidateId, context.auth.userId, inputHash, note);
      return NextResponse.json({ candidate });
    }
    if (action === 'merge') {
      const keepBookId = Number(body.keepBookId);
      if (!Number.isSafeInteger(keepBookId) || keepBookId < 1) {
        throw new ApiError('keepBookId must be a positive integer', 400);
      }
      const result = duplicateReviewService.applyCandidate({
        candidateId,
        actorId: context.auth.userId,
        inputHash,
        keepBookId,
        note,
        confirmBlocked: body.confirmBlocked === true,
      });
      return NextResponse.json(result);
    }
    throw new ApiError('Unknown duplicate review action', 400);
  } catch (error) {
    return rethrowReviewError(error);
  }
}, { logLabel: 'Duplicate review detail PATCH error' });
