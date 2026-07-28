import { duplicateReviewAutoApplyJobService } from '@/services/duplicateReviewAutoApplyJobService';

const raw = process.env.DUPLICATE_REVIEW_WORKER_DATA;
if (!raw) {
  console.error('[DuplicateReviewWorker] Missing DUPLICATE_REVIEW_WORKER_DATA');
  process.exit(1);
}

let data: { jobId: number };
try {
  data = JSON.parse(raw!);
} catch {
  console.error('[DuplicateReviewWorker] Invalid DUPLICATE_REVIEW_WORKER_DATA JSON');
  process.exit(1);
}

if (!data!.jobId) {
  console.error('[DuplicateReviewWorker] Missing jobId');
  process.exit(1);
}

console.log(`[DuplicateReviewWorker] pid ${process.pid} — starting job ${data!.jobId}`);
duplicateReviewAutoApplyJobService.execute(data!.jobId)
  .then(() => {
    if (process.send) process.send({ type: 'done', jobId: data!.jobId });
    process.exit(0);
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[DuplicateReviewWorker] job ${data!.jobId} failed:`, message);
    if (process.send) process.send({ type: 'error', jobId: data!.jobId, message });
    process.exit(1);
  });
