import { getDb } from '@/libs/database';
import { sourceService } from './sourceService';
import type { ScanOptions } from './importers/types';
import type { ImportJob } from '@/types/library';
import { ImportJobRunner } from './import/importJobRunner';
import {
  acquireCatalogWriteLease,
  hasCatalogWriteLease,
  releaseCatalogWriteLease,
} from './import/catalogWriteLock';
import { recreateImportIndexes } from './import/importIndexManager';

const importJobRunner = new ImportJobRunner();

export interface StartImportResult {
  job: ImportJob;
  conflict: boolean;
}

type ImportStartOptions = ScanOptions & { jobId?: number };
type SpawnedImportOptions = ScanOptions & { jobId: number };

// ─── Worker process spawning ─────────────────────────────────────────────────
// Uses indirect require/eval to prevent Turbopack from tracing fork() paths.

function spawnImportWorker(sourceId: number, options: SpawnedImportOptions) {
  const cp = eval('require')('node:child_process');
  const p = eval('require')('node:path');
  const workerPath = p.resolve(p.join(process.cwd(), 'src', 'services', 'importWorker.ts'));
  return cp.fork(workerPath, [], {
    execArgv: ['--import', 'tsx'],
    env: { ...process.env, IMPORT_WORKER_DATA: JSON.stringify({ sourceId, options }) },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
}

function markWorkerFailure(sourceId: number, jobId: number, reason: string): void {
  const db = getDb();

  try {
    // A force-killed worker may have stopped after dropping indexes. CREATE IF
    // NOT EXISTS makes this safe even when it crashed before that phase. Do
    // not touch indexes if this job's expired lease has already been claimed
    // by a newer import.
    if (hasCatalogWriteLease(db, jobId)) {
      recreateImportIndexes(db, (message) => console.warn(`[Import ${sourceId}] recovery: ${message}`));
    }

    const current = db.prepare(`SELECT status FROM import_jobs WHERE id = ?`)
      .get(jobId) as { status: string } | undefined;
    if (current?.status === 'pending' || current?.status === 'running' || current?.status === 'cancelling') {
      const cancelled = current.status === 'cancelling';
      db.prepare(`
        UPDATE import_jobs
        SET status = ?,
            error_log = ?,
            completed_at = unixepoch(),
            current_stage = ?
        WHERE id = ?
      `).run(
        cancelled ? 'cancelled' : 'failed',
        cancelled ? 'Import stopped while cancellation was in progress' : reason,
        cancelled ? 'Остановлено' : 'Ошибка запуска worker',
        jobId,
      );
      db.prepare(`
        UPDATE sources
        SET status = ?, last_sync_at = unixepoch(), last_error = ?
        WHERE id = ?
      `).run(cancelled ? 'active' : 'error', cancelled ? null : reason, sourceId);
    }
  } catch (error) {
    console.error(`[Import ${sourceId}] failed to recover worker ${jobId}:`, error);
  } finally {
    try { releaseCatalogWriteLease(db, jobId); } catch { /* best effort cleanup */ }
  }
}

// ─── Import orchestration ───────────────────────────────────────────────────

export const importService = {
  /**
   * Atomically reserves the global catalog-write slot, creates (or claims) a
   * pending job, and starts its worker. All API entry points must use this
   * method instead of creating an import job themselves.
   */
  startImport(sourceId: number, options: ImportStartOptions = {}): StartImportResult {
    const source = sourceService.findById(sourceId);
    if (!source) throw new Error(`Source not found: ${sourceId}`);

    const db = getDb();
    let jobId = options.jobId;
    let createdHere = false;
    let holderJobId: number | null = null;

    db.transaction(() => {
      if (jobId != null) {
        const queued = db.prepare(`
          SELECT source_id AS sourceId, status
          FROM import_jobs
          WHERE id = ?
        `).get(jobId) as { sourceId: number; status: string } | undefined;
        if (!queued || queued.sourceId !== sourceId) {
          throw new Error(`Import job ${jobId} does not belong to source ${sourceId}`);
        }
        if (queued.status !== 'pending') {
          throw new Error(`Import job ${jobId} is not pending`);
        }
      } else {
        const result = db.prepare(`
          INSERT INTO import_jobs (source_id, status, created_at)
          VALUES (?, 'pending', unixepoch())
        `).run(sourceId);
        jobId = result.lastInsertRowid as number;
        createdHere = true;
      }

      const lease = acquireCatalogWriteLease(db, jobId!);
      if (!lease.acquired) {
        holderJobId = lease.holderJobId;
        // A direct API call has no queue semantics; remove the provisional job
        // so it cannot be mistaken for an import that will eventually start.
        if (createdHere) {
          db.prepare(`DELETE FROM import_jobs WHERE id = ?`).run(jobId);
        }
        return;
      }

      db.prepare(`
        UPDATE sources
        SET status = 'syncing', last_sync_at = unixepoch(), last_error = NULL
        WHERE id = ?
      `).run(sourceId);
    })();

    if (holderJobId != null) {
      const holder = sourceService.getJob(holderJobId);
      if (!holder) {
        throw new Error('Catalog write lock is held by an unknown job');
      }
      return { job: holder, conflict: true };
    }

    const job = sourceService.getJob(jobId!);
    if (!job) throw new Error(`Import job ${jobId} was not created`);

    this.runImport(sourceId, { ...options, jobId: job.id }).catch(() => {
      // The failure path persists a terminal state and releases the lease.
    });

    return { job, conflict: false };
  },

  /** Cancel a queued or running import for the given source. */
  cancelImport(sourceId: number): boolean {
    const db = getDb();
    const job = db.prepare(`
      SELECT id, status
      FROM import_jobs
      WHERE source_id = ? AND status IN ('pending', 'running', 'cancelling')
      ORDER BY id DESC
      LIMIT 1
    `).get(sourceId) as { id: number; status: string } | undefined;
    if (!job) return false;

    if (job.status === 'pending') {
      db.transaction(() => {
        db.prepare(`
          UPDATE import_jobs
          SET status = 'cancelled', completed_at = unixepoch(), current_stage = 'Остановлено'
          WHERE id = ? AND status = 'pending'
        `).run(job.id);
        db.prepare(`
          UPDATE sources
          SET status = 'active', last_sync_at = unixepoch()
          WHERE id = ?
        `).run(sourceId);
        releaseCatalogWriteLease(db, job.id);
      })();
    } else if (job.status === 'running') {
      db.prepare(`UPDATE import_jobs SET status = 'cancelling' WHERE id = ?`).run(job.id);
    }

    console.log(`[Import ${sourceId}] cancellation requested (job ${job.id})`);
    return true;
  },

  /**
   * Spawn an already-reserved import in a worker process. Kept public for the
   * INPX compatibility queue; callers must acquire the lease through
   * startImport() first.
   */
  runImport(sourceId: number, options: SpawnedImportOptions): Promise<ImportJob> {
    const source = sourceService.findById(sourceId);
    if (!source) {
      const error = new Error(`Source not found: ${sourceId}`);
      markWorkerFailure(sourceId, options.jobId, error.message);
      return Promise.reject(error);
    }

    const jobId = options.jobId;
    try {
      const child = spawnImportWorker(sourceId, options);
      let failureHandled = false;
      const failOnce = (reason: string) => {
        if (failureHandled) return;
        failureHandled = true;
        markWorkerFailure(sourceId, jobId, reason);
      };

      console.log(`[Import ${sourceId}] worker process spawned (pid ${child.pid})`);

      child.on('exit', (code: number | null, signal: string | null) => {
        if (code !== 0) {
          failOnce(`Worker process crashed (exit code ${code}${signal ? `, signal ${signal}` : ''})`);
        }
      });

      child.on('error', (error: Error) => {
        failOnce(`Worker process failed to start: ${error.message}`);
      });

      child.unref();
      return Promise.resolve(sourceService.getJob(jobId)!);
    } catch (error: any) {
      const message = `Worker process failed to start: ${error.message}`;
      markWorkerFailure(sourceId, jobId, message);
      return Promise.reject(error);
    }
  },

  /** Execute the full import in the worker process. */
  async _executeImport(
    sourceId: number,
    options?: ScanOptions & { jobId?: number },
  ): Promise<ImportJob> {
    return importJobRunner.run(sourceId, options);
  },
};
