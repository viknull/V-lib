import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  checkpointDatabase,
  getDatabaseSpaceUsage,
  optimizeDatabase,
  vacuumDatabase,
} from '../src/libs/databaseMaintenance';

function assertSmoke(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`[db-maintenance-smoke] ${message}`);
}

const root = mkdtempSync(join(tmpdir(), 'book-lib-db-maintenance-'));
const databasePath = join(root, 'maintenance.db');
const db = new Database(databasePath);
try {
  db.pragma('journal_mode = WAL');
  db.exec(`CREATE TABLE fixture (id INTEGER PRIMARY KEY, value TEXT)`);
  db.exec(`CREATE INDEX fixture_value ON fixture(value)`);
  db.exec(`
    WITH RECURSIVE sequence(value) AS (
      VALUES(1) UNION ALL SELECT value + 1 FROM sequence WHERE value < 20000
    )
    INSERT INTO fixture (value) SELECT hex(randomblob(200)) FROM sequence
  `);
  db.exec(`DELETE FROM fixture WHERE id <= 18000`);

  const optimization = optimizeDatabase(db, { allTables: true });
  const checkpoint = checkpointDatabase(db, 'PASSIVE');
  const before = getDatabaseSpaceUsage(db);
  const vacuum = vacuumDatabase(db);
  assertSmoke(optimization.durationMs >= 0, 'optimize did not return timing');
  assertSmoke(!checkpoint.busy, 'PASSIVE checkpoint reported busy in an isolated database');
  assertSmoke(before.freeRatio > 0.5, `fixture free ratio is only ${before.freeRatio}`);
  assertSmoke(vacuum.after.totalBytes < vacuum.before.totalBytes, 'VACUUM did not reclaim pages');
  assertSmoke(vacuum.after.freePages === 0, 'VACUUM left free pages');
  console.log('[db-maintenance-smoke] ok: optimize, PASSIVE checkpoint and guarded VACUUM');
} finally {
  db.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}
