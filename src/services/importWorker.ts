/**
 * Import worker — runs the book import in a separate Node.js process
 * so the main thread stays free for API requests.
 *
 * Spawned via: fork('src/services/importWorker.ts', [], { execArgv: ['--import', 'tsx'] })
 * Config via: process.env.IMPORT_WORKER_DATA (JSON: { sourceId, options })
 *
 * All progress is stored in the DB (import_jobs table).
 * The UI polls the DB — no IPC needed for status updates.
 */

import { importService } from '@/services/importService';

const raw = process.env.IMPORT_WORKER_DATA;
if (!raw) {
  console.error('[ImportWorker] Missing IMPORT_WORKER_DATA env');
  process.exit(1);
}

let data: { sourceId: number; options: any };
try {
  data = JSON.parse(raw);
} catch {
  console.error('[ImportWorker] Invalid IMPORT_WORKER_DATA JSON');
  process.exit(1);
}

const { sourceId, options } = data;

if (!sourceId) {
  console.error('[ImportWorker] Missing sourceId');
  process.exit(1);
}

console.log(`[ImportWorker] pid ${process.pid} — starting import for source ${sourceId}`);

importService._executeImport(sourceId, options)
  .then(() => {
    console.log(`[ImportWorker] pid ${process.pid} — import completed for source ${sourceId}`);
    // Notify parent via IPC if channel exists
    if (process.send) {
      process.send({ type: 'done', sourceId });
    }
    process.exit(0);
  })
  .catch((err) => {
    console.error(`[ImportWorker] pid ${process.pid} — import failed for source ${sourceId}:`, err.message);
    if (process.send) {
      process.send({ type: 'error', sourceId, message: err.message });
    }
    process.exit(1);
  });
