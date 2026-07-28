import Database from 'better-sqlite3';
import { join } from 'path';
import { registerDbFunctions, runMigrations } from './migrations';
import { checkpointDatabase, optimizeDatabase } from './databaseMaintenance';

/** Replace ё→е / Ё→Е so FTS and search treat them identically */
export function normalizeYo(s: string): string {
  return s.replace(/ё/g, 'е').replace(/Ё/g, 'Е');
}

/** Precompute natural sort key: lowercase + zero-pad numbers for index-friendly sorting */
export function naturalSortKey(s: string | null | undefined): string {
  if (s == null) return '';
  return s.toLowerCase().replace(/\d+/g, (m) => m.padStart(20, '0'));
}

// @ts-ignore - better-sqlite3 имеет типы
let db: Database | null = null;
let startupCleanupDone = false;

function tableExists(database: any, tableName: string): boolean {
  return database.prepare(
    `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`
  ).get(tableName) != null;
}

function shouldRunStartupCleanup(): boolean {
  if (startupCleanupDone) return false;
  if (
    process.env.IMPORT_WORKER_DATA
    || process.env.INPX_EXPORT_WORKER_DATA
    || process.env.SCAN_WORKER_DATA
    || process.env.DUPLICATE_REVIEW_WORKER_DATA
  ) return false;

  const lifecycle = process.env.npm_lifecycle_event;
  return lifecycle === 'dev' ||
    lifecycle === 'start' ||
    process.env.NEXT_RUNTIME != null ||
    process.env.FORCE_TASK_STARTUP_CLEANUP === '1';
}

function stopStaleJobsFromPreviousProcess(database: any): void {
  if (!shouldRunStartupCleanup()) return;
  startupCleanupDone = true;

  const message = 'Backend restarted; task was force-stopped';
  const activeStatuses = `'pending','running','cancelling'`;

  try {
    database.transaction(() => {
      if (tableExists(database, 'import_jobs')) {
        database.prepare(`
          UPDATE import_jobs
          SET status = 'cancelled',
              error_log = CASE
                WHEN error_log IS NULL OR error_log = '' THEN @message
                ELSE error_log || char(10) || @message
              END,
              current_stage = 'Остановлено при перезапуске backend',
              completed_at = unixepoch()
          WHERE status IN (${activeStatuses})
        `).run({ message });
      }

      if (tableExists(database, 'admin_jobs')) {
        database.prepare(`
          UPDATE admin_jobs
          SET status = 'cancelled',
              error_log = CASE
                WHEN error_log IS NULL OR error_log = '' THEN @message
                ELSE error_log || char(10) || @message
              END,
              current_stage = 'Остановлено при перезапуске backend',
              completed_at = unixepoch()
          WHERE status IN (${activeStatuses})
        `).run({ message });
      }

      if (tableExists(database, 'scan_jobs')) {
        database.prepare(`
          UPDATE scan_jobs
          SET status = 'failed',
              error_log = CASE
                WHEN error_log IS NULL OR error_log = '' THEN @jsonMessage
                ELSE error_log
              END,
              completed_at = datetime('now')
          WHERE status IN (${activeStatuses})
        `).run({ jsonMessage: JSON.stringify([message]) });
      }

      if (tableExists(database, 'sources')) {
        database.prepare(`
          UPDATE sources
          SET status = 'error',
              last_sync_at = unixepoch(),
              last_error = @message
          WHERE status = 'syncing'
        `).run({ message });
      }
    })();
  } catch (error) {
    console.warn('[database] Failed to force-stop stale jobs on startup:', error);
  }
}

// @ts-ignore - better-sqlite3 имеет типы
export function getDb(): Database {
  if (!db) {
    const dbPath = process.env.DATABASE_PATH || join(process.cwd(), 'data', 'library.db');
    db = new Database(dbPath);
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('busy_timeout = 5000');
    db.pragma('cache_size = -64000');
    db.pragma('temp_store = MEMORY');
    db.pragma('mmap_size = 268435456');
    db.pragma('journal_size_limit = 67108864');
    db.pragma('foreign_keys = ON');

    registerDbFunctions(db);
    runMigrations(db);
    stopStaleJobsFromPreviousProcess(db);
    // SQLite 3.46+ bounds any ANALYZE work performed by optimize, making this
    // suitable for a long-lived connection even on million-book catalogs.
    optimizeDatabase(db, { allTables: true });
  }
  return db;
}

export function closeDb(): void {
  if (db) {
    try { optimizeDatabase(db); } catch { /* best effort */ }
    try { checkpointDatabase(db, 'PASSIVE'); } catch { /* best effort */ }
    db.close();
    db = null;
  }
}
