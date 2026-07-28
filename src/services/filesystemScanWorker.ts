import { closeDb, getDb } from '@/libs/database';
import { runScan } from '@/services/scanService';
import { scanJobService } from '@/services/scanJobService';
import {
  filesystemScanLeaseOwner,
  hasCatalogWriteLease,
  heartbeatCatalogWriteLease,
  releaseCatalogWriteLease,
} from '@/services/import/catalogWriteLock';
import type { FilesystemScanWorkerPayload } from '@/services/filesystemScanService';

function readPayload(): FilesystemScanWorkerPayload {
  const raw = process.env.SCAN_WORKER_DATA;
  if (!raw) throw new Error('Missing SCAN_WORKER_DATA');
  const value = JSON.parse(raw) as Partial<FilesystemScanWorkerPayload>;
  if (
    !Number.isSafeInteger(value.jobId) || Number(value.jobId) <= 0
    || !Number.isSafeInteger(value.libraryId) || Number(value.libraryId) <= 0
    || typeof value.rootAbsPath !== 'string' || value.rootAbsPath.length === 0
    || (value.coversPath != null && typeof value.coversPath !== 'string')
  ) {
    throw new Error('Invalid filesystem scan worker payload');
  }
  return value as FilesystemScanWorkerPayload;
}

async function main(): Promise<void> {
  const payload = readPayload();
  const db = getDb();
  const owner = filesystemScanLeaseOwner(payload.jobId);
  if (!hasCatalogWriteLease(db, owner)) throw new Error('Filesystem scan lease is missing or expired');

  const heartbeat = setInterval(() => {
    try { heartbeatCatalogWriteLease(db, owner); } catch { /* parent detects worker exit */ }
  }, 60_000);
  heartbeat.unref();

  try {
    await runScan(payload.jobId, payload.libraryId, payload.rootAbsPath, payload.coversPath);
    const job = scanJobService.getById(payload.jobId);
    if (job?.status !== 'completed') {
      throw new Error(job?.errorLog.join('\n') || `Filesystem scan ended with status ${job?.status ?? 'unknown'}`);
    }
  } finally {
    clearInterval(heartbeat);
    try { releaseCatalogWriteLease(db, owner); } catch { /* parent also performs cleanup */ }
  }
}

main()
  .then(() => {
    console.log('[FilesystemScanWorker] scan completed');
    closeDb();
    process.exit(0);
  })
  .catch((error) => {
    console.error('[FilesystemScanWorker] scan failed:', error);
    closeDb();
    process.exit(1);
  });
