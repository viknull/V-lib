import { getDb } from '@/libs/database';
import { adminJobService } from './adminJobService';
import type { AdminJob, FilesystemScanJobPayload, FilesystemScanJobResult } from '@/types/admin';

export interface ScanJob {
  id: number;
  libraryId: number;
  status: string;
  totalFiles: number;
  processedFiles: number;
  added: number;
  updated: number;
  moved: number;
  removed: number;
  errors: number;
  errorLog: string[];
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string | null;
}

function parseErrorLog(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [String(parsed)];
  } catch {
    return [raw];
  }
}

function formatUnixTime(value: number | null): string | null {
  return value ? new Date(value * 1000).toISOString() : null;
}

function scanPayload(job: AdminJob): FilesystemScanJobPayload | null {
  const payload = job.payload as FilesystemScanJobPayload | null;
  return payload && typeof payload.libraryId === 'number' ? payload : null;
}

function scanResult(job: AdminJob): FilesystemScanJobResult {
  const result = job.result as FilesystemScanJobResult | null;
  const persistedErrorLog = parseErrorLog(job.errorLog);
  return {
    added: result?.added ?? 0,
    updated: result?.updated ?? 0,
    moved: result?.moved ?? 0,
    removed: result?.removed ?? 0,
    errors: result?.errors ?? 0,
    errorLog: persistedErrorLog.length > 0 ? persistedErrorLog : result?.errorLog ?? [],
  };
}

function mapAdminScanJob(row: AdminJob): ScanJob {
  const payload = scanPayload(row);
  const result = scanResult(row);
  return {
    id: row.id,
    libraryId: payload?.libraryId ?? 0,
    status: row.status,
    totalFiles: row.totalItems,
    processedFiles: row.processedItems,
    added: result.added,
    updated: result.updated,
    moved: result.moved,
    removed: result.removed,
    errors: result.errors,
    errorLog: result.errorLog ?? [],
    startedAt: formatUnixTime(row.startedAt),
    completedAt: formatUnixTime(row.completedAt),
    createdAt: formatUnixTime(row.createdAt),
  };
}

export const scanJobService = {
  expireStale(libraryId: number, staleTimeoutMs: number): void {
    const cutoff = Math.floor(Date.now() / 1000) - Math.floor(staleTimeoutMs / 1000);
    for (const job of this.listByLibrary(libraryId, 200)) {
      if (job.status === 'running' && job.startedAt && Date.parse(job.startedAt) / 1000 < cutoff) {
        this.markFailed(job.id, 'Timed out');
      }
    }
  },

  findRunning(libraryId: number): ScanJob | undefined {
    return this.listByLibrary(libraryId, 50)
      .find((job) => job.status === 'pending' || job.status === 'running' || job.status === 'cancelling');
  },

  createRunning(libraryId: number): ScanJob {
    const job = adminJobService.createJob('filesystem_scan', { libraryId });
    adminJobService.updateJob(job.id, {
      status: 'running',
      startedAt: Math.floor(Date.now() / 1000),
      currentStage: 'Сканирование файлов...',
      result: emptyResult(),
    });
    return this.getById(job.id)!;
  },

  getById(jobId: number): ScanJob | undefined {
    const row = adminJobService.getJob(jobId);
    if (!row || row.kind !== 'filesystem_scan') return undefined;
    return mapAdminScanJob(row);
  },

  getLatest(libraryId: number): ScanJob | undefined {
    return this.listByLibrary(libraryId, 1)[0];
  },

  getLatestByLibraries(libraryIds: number[]): Map<number, ScanJob> {
    const uniqueIds = [...new Set(libraryIds.filter((id) => Number.isSafeInteger(id) && id > 0))];
    if (uniqueIds.length === 0) return new Map();
    const db = getDb();
    const placeholders = uniqueIds.map(() => '?').join(', ');
    const rows = db.prepare(`
      SELECT *
      FROM (
        SELECT
          aj.*,
          CAST(json_extract(aj.payload_json, '$.libraryId') AS INTEGER) AS scan_library_id,
          ROW_NUMBER() OVER (
            PARTITION BY CAST(json_extract(aj.payload_json, '$.libraryId') AS INTEGER)
            ORDER BY aj.created_at DESC, aj.id DESC
          ) AS library_job_rank
        FROM admin_jobs aj
        WHERE aj.kind = 'filesystem_scan'
          AND CAST(json_extract(aj.payload_json, '$.libraryId') AS INTEGER) IN (${placeholders})
      ) ranked
      WHERE library_job_rank = 1
    `).all(...uniqueIds) as Array<Record<string, any> & { scan_library_id: number }>;

    return new Map(rows.map((row) => {
      const mapped = mapAdminScanJob(mapAdminJobCompat(row));
      return [row.scan_library_id, mapped];
    }));
  },

  listByLibrary(libraryId: number, limit = 20): ScanJob[] {
    return adminJobService
      .listJobs('filesystem_scan', Math.max(200, limit))
      .filter((job) => scanPayload(job)?.libraryId === libraryId)
      .slice(0, limit)
      .map(mapAdminScanJob);
  },

  setTotal(jobId: number, totalFiles: number): void {
    adminJobService.updateJob(jobId, {
      totalItems: totalFiles,
      currentStage: 'Сканирование файлов...',
    });
  },

  updateProgress(jobId: number, processedFiles: number, stats: Partial<FilesystemScanJobResult>): void {
    adminJobService.updateJob(jobId, {
      processedItems: processedFiles,
      result: normalizeResult(stats),
    });
  },

  markCompleted(
    jobId: number,
    totalFiles: number,
    processedFiles: number,
    stats: FilesystemScanJobResult,
  ): void {
    const result = normalizeResult(stats);
    adminJobService.updateJob(jobId, {
      status: 'completed',
      totalItems: totalFiles,
      processedItems: processedFiles,
      result,
      errorLog: result.errorLog && result.errorLog.length > 0 ? JSON.stringify(result.errorLog) : null,
      currentStage: 'Готово',
      completedAt: Math.floor(Date.now() / 1000),
    });
  },

  markFailed(jobId: number, error: unknown): void {
    adminJobService.updateJob(jobId, {
      status: 'failed',
      errorLog: JSON.stringify([String(error)]),
      currentStage: 'Ошибка',
      completedAt: Math.floor(Date.now() / 1000),
    });
  },
};

function mapAdminJobCompat(row: Record<string, any>): AdminJob {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    payload: parseJsonOrNull(row.payload_json),
    result: parseJsonOrNull(row.result_json),
    totalItems: row.total_items,
    processedItems: row.processed_items,
    errorLog: row.error_log,
    currentStage: row.current_stage || undefined,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
  } as AdminJob;
}

function parseJsonOrNull(raw: unknown): unknown {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function emptyResult(): FilesystemScanJobResult {
  return {
    added: 0,
    updated: 0,
    moved: 0,
    removed: 0,
    errors: 0,
    errorLog: [],
  };
}

function normalizeResult(stats: Partial<FilesystemScanJobResult>): FilesystemScanJobResult {
  return {
    added: stats.added ?? 0,
    updated: stats.updated ?? 0,
    moved: stats.moved ?? 0,
    removed: stats.removed ?? 0,
    errors: stats.errors ?? 0,
    errorLog: stats.errorLog ?? [],
  };
}
