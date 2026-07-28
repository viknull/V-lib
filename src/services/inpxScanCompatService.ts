import { importService } from './importService';
import { inpxSourceCompatService } from './inpxSourceCompatService';
import { sourceService } from './sourceService';
import type { ImportJob } from '@/types/library';

export interface CompatScanJob {
  id: number;
  libraryId: number;
  sourceId: number;
  status: string;
  totalFiles: number;
  processedFiles: number;
  added: number;
  updated: number;
  moved: number;
  removed: number;
  errors: number;
  errorLog: string[];
  currentStage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string | null;
}

const ACTIVE_STATUSES = new Set(['pending', 'running', 'cancelling']);
const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled']);
const JOB_POLL_INTERVAL_MS = 2000;

function formatUnixTime(value: number | null): string | null {
  return value ? new Date(value * 1000).toISOString() : null;
}

function parseErrorLog(raw: string | null): string[] {
  return raw ? raw.split('\n').filter(Boolean) : [];
}

function mapJob(job: ImportJob, libraryId: number): CompatScanJob {
  return {
    id: job.id,
    libraryId,
    sourceId: job.sourceId,
    status: job.status,
    totalFiles: job.totalItems,
    processedFiles: job.processedItems,
    added: job.added,
    updated: job.updated,
    moved: 0,
    removed: 0,
    errors: job.errors,
    errorLog: parseErrorLog(job.errorLog),
    currentStage: job.currentStage ?? null,
    startedAt: formatUnixTime(job.startedAt),
    completedAt: formatUnixTime(job.completedAt),
    createdAt: formatUnixTime(job.createdAt),
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForJobCompletion(jobId: number): Promise<void> {
  while (true) {
    const job = sourceService.getJob(jobId);
    if (!job || TERMINAL_STATUSES.has(job.status)) return;
    await sleep(JOB_POLL_INTERVAL_MS);
  }
}

async function runQueuedImports(
  queue: { sourceId: number; jobId: number }[],
  force: boolean,
): Promise<void> {
  for (const item of queue) {
    try {
      // The compatibility rescan may queue several INPX sources. Claim the
      // global catalog-write lease only when each item reaches the head of the
      // queue, rather than allowing its pending row to bypass the lock.
      while (true) {
        const started = importService.startImport(item.sourceId, {
          jobId: item.jobId,
          incremental: !force,
        });
        if (!started.conflict) break;
        await waitForJobCompletion(started.job.id);
      }
      await waitForJobCompletion(item.jobId);
    } catch (err: any) {
      sourceService.updateJob(item.jobId, {
        status: 'failed',
        errorLog: String(err?.message || err),
        completedAt: Math.floor(Date.now() / 1000),
      });
    }
  }
}

export const inpxScanCompatService = {
  hasSources(libraryId: number): boolean {
    return inpxSourceCompatService.findCanonicalByLibrary(libraryId).length > 0;
  },

  listJobs(libraryId: number, limit = 20): CompatScanJob[] {
    const sources = inpxSourceCompatService.findCanonicalByLibrary(libraryId);
    return sources
      .flatMap((source) => sourceService.getJobsBySource(source.id, limit))
      .sort((a, b) => b.createdAt - a.createdAt || b.id - a.id)
      .slice(0, limit)
      .map((job) => mapJob(job, libraryId));
  },

  getLatest(libraryId: number): CompatScanJob | undefined {
    return this.listJobs(libraryId, 1)[0];
  },

  findRunning(libraryId: number): CompatScanJob | undefined {
    return this.listJobs(libraryId, 20).find((job) => ACTIVE_STATUSES.has(job.status));
  },

  startRescan(libraryId: number, force = false): CompatScanJob[] {
    const sources = inpxSourceCompatService.findCanonicalByLibrary(libraryId);
    const queue = sources.map((source) => {
      const job = sourceService.createJob(source.id);
      return { sourceId: source.id, jobId: job.id };
    });

    runQueuedImports(queue, force).catch(() => { /* per-job errors are persisted */ });

    return queue.map(({ jobId }) => {
      const job = sourceService.getJob(jobId)!;
      return mapJob(sourceService.getJob(job.id) ?? job, libraryId);
    });
  },
};
