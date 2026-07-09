import { inpxExportService } from '@/services/inpxExportService';

const raw = process.env.INPX_EXPORT_WORKER_DATA;
if (!raw) {
  console.error('[InpxExportWorker] Missing INPX_EXPORT_WORKER_DATA env');
  process.exit(1);
}

let data: { jobId: number };
try {
  data = JSON.parse(raw);
} catch {
  console.error('[InpxExportWorker] Invalid INPX_EXPORT_WORKER_DATA JSON');
  process.exit(1);
}

if (!data.jobId) {
  console.error('[InpxExportWorker] Missing jobId');
  process.exit(1);
}

console.log(`[InpxExportWorker] pid ${process.pid} — starting export job ${data.jobId}`);

inpxExportService._executeExport(data.jobId)
  .then(() => {
    console.log(`[InpxExportWorker] pid ${process.pid} — export completed for job ${data.jobId}`);
    if (process.send) process.send({ type: 'done', jobId: data.jobId });
    process.exit(0);
  })
  .catch((err) => {
    console.error(`[InpxExportWorker] pid ${process.pid} — export failed for job ${data.jobId}:`, err.message);
    if (process.send) process.send({ type: 'error', jobId: data.jobId, message: err.message });
    process.exit(1);
  });
