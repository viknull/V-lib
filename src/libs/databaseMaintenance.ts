import { performance } from 'perf_hooks';

type Db = any;

export type WalCheckpointMode = 'PASSIVE' | 'FULL' | 'RESTART' | 'TRUNCATE';

export interface WalCheckpointResult {
  mode: WalCheckpointMode;
  busy: boolean;
  logFrames: number;
  checkpointedFrames: number;
  durationMs: number;
}

export interface DatabaseOptimizationResult {
  allTables: boolean;
  messages: string[];
  durationMs: number;
}

export interface DatabaseSpaceUsage {
  pageCount: number;
  pageSize: number;
  freePages: number;
  totalBytes: number;
  freeBytes: number;
  freeRatio: number;
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Fast bounded planner maintenance (SQLite 3.46+ limits ANALYZE internally). */
export function optimizeDatabase(
  db: Db,
  options: { allTables?: boolean } = {},
): DatabaseOptimizationResult {
  const allTables = options.allTables === true;
  const startedAt = performance.now();
  const rows = db.pragma(allTables ? 'optimize = 0x10002' : 'optimize') as Array<Record<string, unknown>>;
  return {
    allTables,
    messages: rows.flatMap((row) => Object.values(row).map(String)),
    durationMs: roundMs(performance.now() - startedAt),
  };
}

/**
 * PASSIVE never waits for readers/writers. Blocking modes are exposed only
 * for explicit maintenance commands and should not be used in request paths.
 */
export function checkpointDatabase(
  db: Db,
  mode: WalCheckpointMode = 'PASSIVE',
): WalCheckpointResult {
  const startedAt = performance.now();
  const row = db.prepare(`PRAGMA wal_checkpoint(${mode})`).get() as {
    busy: number;
    log: number;
    checkpointed: number;
  };
  return {
    mode,
    busy: row.busy !== 0,
    logFrames: row.log,
    checkpointedFrames: row.checkpointed,
    durationMs: roundMs(performance.now() - startedAt),
  };
}

export function getDatabaseSpaceUsage(db: Db): DatabaseSpaceUsage {
  const pageCount = db.pragma('page_count', { simple: true }) as number;
  const pageSize = db.pragma('page_size', { simple: true }) as number;
  const freePages = db.pragma('freelist_count', { simple: true }) as number;
  return {
    pageCount,
    pageSize,
    freePages,
    totalBytes: pageCount * pageSize,
    freeBytes: freePages * pageSize,
    freeRatio: pageCount > 0 ? freePages / pageCount : 0,
  };
}

function tableExists(db: Db, name: string): boolean {
  return db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name) != null;
}

/** VACUUM must never compete with a catalog writer or a running admin job. */
export function listActiveDatabaseJobs(db: Db): string[] {
  const active: string[] = [];
  if (tableExists(db, 'background_locks')) {
    const locks = db.prepare(`
      SELECT resource, owner FROM background_locks WHERE expires_at >= unixepoch()
    `).all() as Array<{ resource: string; owner: string }>;
    active.push(...locks.map((row) => `${row.resource}:${row.owner}`));
  }
  if (tableExists(db, 'import_jobs')) {
    const jobs = db.prepare(`
      SELECT id FROM import_jobs WHERE status IN ('pending', 'running', 'cancelling')
    `).all() as Array<{ id: number }>;
    active.push(...jobs.map((row) => `import:${row.id}`));
  }
  if (tableExists(db, 'admin_jobs')) {
    const jobs = db.prepare(`
      SELECT id, kind FROM admin_jobs WHERE status IN ('pending', 'running', 'cancelling')
    `).all() as Array<{ id: number; kind: string }>;
    active.push(...jobs.map((row) => `${row.kind}:${row.id}`));
  }
  return [...new Set(active)];
}

export function vacuumDatabase(db: Db): { durationMs: number; before: DatabaseSpaceUsage; after: DatabaseSpaceUsage } {
  const activeJobs = listActiveDatabaseJobs(db);
  if (activeJobs.length > 0) {
    throw new Error(`VACUUM refused while jobs are active: ${activeJobs.join(', ')}`);
  }
  const before = getDatabaseSpaceUsage(db);
  const checkpoint = checkpointDatabase(db, 'TRUNCATE');
  if (checkpoint.busy) {
    throw new Error('VACUUM refused because another database connection is active');
  }
  const startedAt = performance.now();
  db.exec('VACUUM');
  const durationMs = roundMs(performance.now() - startedAt);
  optimizeDatabase(db, { allTables: true });
  return { durationMs, before, after: getDatabaseSpaceUsage(db) };
}
