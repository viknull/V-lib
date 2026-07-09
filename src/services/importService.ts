import { getDb } from '@/libs/database';
import { sourceService } from './sourceService';
import type { ScanOptions } from './importers/types';
import type { ImportJob } from '@/types/library';
import { ImportJobRunner } from './import/importJobRunner';

const importJobRunner = new ImportJobRunner();

// ─── Worker process spawning ─────────────────────────────────────────────────
// Uses indirect require/eval to prevent Turbopack from tracing fork() paths.

function spawnImportWorker(sourceId: number, options: any) {
  const cp = eval("require")('node:child_process');
  const p = eval("require")('node:path');
  const workerPath = p.resolve(p.join(process.cwd(), 'src', 'services', 'importWorker.ts'));
  return cp.fork(workerPath, [], {
    execArgv: ['--import', 'tsx'],
    env: { ...process.env, IMPORT_WORKER_DATA: JSON.stringify({ sourceId, options }) },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
}

// ─── Import orchestration ───────────────────────────────────────────────────

export const importService = {

  /** Cancel a running import for the given source.
   *  Uses DB job status as the signalling channel (survives Next.js HMR). */
  cancelImport(sourceId: number): boolean {
    const db = getDb();
    const job = db.prepare(
      `SELECT id FROM import_jobs WHERE source_id = ? AND status = 'running' ORDER BY id DESC LIMIT 1`
    ).get(sourceId) as { id: number } | undefined;
    if (!job) return false;
    db.prepare(`UPDATE import_jobs SET status = 'cancelling' WHERE id = ?`).run(job.id);
    console.log(`[Import ${sourceId}] cancellation requested (job ${job.id})`);
    return true;
  },

  /**
   * Spawn import in a worker process (frees the main thread for API requests).
   * Falls back to inline execution if worker spawn fails.
   */
  runImport(
    sourceId: number,
    options?: ScanOptions & { jobId?: number },
  ): Promise<ImportJob> {
    const source = sourceService.findById(sourceId);
    if (!source) throw new Error(`Source not found: ${sourceId}`);

    const jobId = options?.jobId;

    try {
      const child = spawnImportWorker(sourceId, options);

      console.log(`[Import ${sourceId}] worker process spawned (pid ${child.pid})`);

      child.on('exit', (code: number | null, signal: string | null) => {
        if (code !== 0 && jobId) {
          console.error(`[Import ${sourceId}] worker exited with code ${code}`);
          try {
            const db = getDb();
            db.prepare(
              `UPDATE import_jobs SET status = 'failed', error_log = ?, completed_at = unixepoch()
               WHERE id = ? AND status IN ('running', 'pending')`
            ).run(
              `Worker process crashed (exit code ${code}${signal ? `, signal ${signal}` : ''})`,
              jobId,
            );
            sourceService.updateSyncStatus(sourceId, 'error', undefined, 'Import worker crashed');
          } catch {}
        }
      });

      child.on('error', (err: Error) => {
        console.error(`[Import ${sourceId}] worker spawn error:`, err.message);
        if (jobId) {
          try {
            sourceService.updateJob(jobId, {
              status: 'failed',
              errorLog: `Worker process failed to start: ${err.message}`,
              completedAt: Math.floor(Date.now() / 1000),
            });
            sourceService.updateSyncStatus(sourceId, 'error', undefined, 'Import worker failed to start');
          } catch {}
        }
      });

      // Disconnect IPC so parent doesn't wait for child to exit
      child.unref();

    } catch (err: any) {
      // fork() itself failed (tsx not available, etc.) — fall back to inline
      console.warn(`[Import ${sourceId}] worker spawn failed (${err.message}), running inline`);
      this._executeImport(sourceId, options).catch(() => {});
    }

    return Promise.resolve(
      jobId ? sourceService.getJob(jobId)! : sourceService.createJob(sourceId)
    );
  },

  /**
   * Execute the full import in the current process.
   * Called directly by importWorker.ts (worker process).
   */
  async _executeImport(
    sourceId: number,
    options?: ScanOptions & { jobId?: number },
  ): Promise<ImportJob> {
    return importJobRunner.run(sourceId, options);
  },
};
