import { getDb } from '@/libs/database';
import {
  acquireCatalogWriteLease,
  filesystemScanLeaseOwner,
  releaseCatalogWriteLease,
} from '@/services/import/catalogWriteLock';
import { scanJobService } from '@/services/scanJobService';

export interface FilesystemScanWorkerPayload {
  jobId: number;
  libraryId: number;
  rootAbsPath: string;
  coversPath?: string;
}

export type StartFilesystemScanResult =
  | { started: true }
  | { started: false; holderOwner: string | null };

function spawnFilesystemScanWorker(payload: FilesystemScanWorkerPayload) {
  // Indirect require keeps Turbopack from tracing the fork target into routes.
  const cp = eval('require')('node:child_process') as typeof import('node:child_process');
  const path = eval('require')('node:path') as typeof import('node:path');
  const workerPath = path.resolve(path.join(process.cwd(), 'src', 'services', 'filesystemScanWorker.ts'));
  return cp.fork(workerPath, [], {
    execArgv: ['--import', 'tsx'],
    env: { ...process.env, SCAN_WORKER_DATA: JSON.stringify(payload) },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
}

export function startFilesystemScanWorker(
  payload: FilesystemScanWorkerPayload,
): StartFilesystemScanResult {
  const db = getDb();
  const owner = filesystemScanLeaseOwner(payload.jobId);
  const lease = acquireCatalogWriteLease(db, owner);
  if (!lease.acquired) {
    scanJobService.markFailed(payload.jobId, `Catalog write job is already active: ${lease.holderOwner ?? 'unknown'}`);
    return { started: false, holderOwner: lease.holderOwner };
  }

  try {
    const child = spawnFilesystemScanWorker(payload);
    let finalized = false;
    const finalize = (reason?: string) => {
      if (finalized) return;
      finalized = true;
      try {
        const job = scanJobService.getById(payload.jobId);
        if (job && (job.status === 'pending' || job.status === 'running' || job.status === 'cancelling')) {
          scanJobService.markFailed(payload.jobId, reason ?? 'Filesystem scan worker exited before completion');
        }
      } finally {
        try { releaseCatalogWriteLease(db, owner); } catch { /* worker may have released it */ }
      }
    };

    child.on('exit', (code, signal) => {
      finalize(code === 0
        ? undefined
        : `Filesystem scan worker crashed (exit code ${code}${signal ? `, signal ${signal}` : ''})`);
    });
    child.on('error', (error) => finalize(`Filesystem scan worker failed to start: ${error.message}`));
    child.unref();
    return { started: true };
  } catch (error) {
    releaseCatalogWriteLease(db, owner);
    scanJobService.markFailed(payload.jobId, error);
    throw error;
  }
}
