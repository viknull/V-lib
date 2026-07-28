import Database from 'better-sqlite3';
import { existsSync, statfsSync, statSync } from 'fs';
import { dirname, resolve } from 'path';
import {
  checkpointDatabase,
  getDatabaseSpaceUsage,
  listActiveDatabaseJobs,
  optimizeDatabase,
  vacuumDatabase,
} from '../src/libs/databaseMaintenance';

function optionValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function formatBytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}

const json = process.argv.includes('--json');
const vacuum = process.argv.includes('--vacuum');
const vacuumIfNeeded = process.argv.includes('--vacuum-if-needed');
const thresholdRaw = Number(optionValue('--threshold') ?? 0.1);
if (!Number.isFinite(thresholdRaw) || thresholdRaw < 0 || thresholdRaw > 1) {
  throw new Error('--threshold must be a number from 0 to 1');
}

const databasePath = resolve(optionValue('--db') || process.env.DATABASE_PATH || 'data/library.db');
if (!existsSync(databasePath)) throw new Error(`Database does not exist: ${databasePath}`);

const db = new Database(databasePath, { fileMustExist: true });
db.pragma('busy_timeout = 5000');
try {
  const before = getDatabaseSpaceUsage(db);
  const activeJobs = listActiveDatabaseJobs(db);
  const optimization = optimizeDatabase(db, { allTables: true });
  const checkpoint = checkpointDatabase(db, 'PASSIVE');
  const shouldVacuum = vacuum || (vacuumIfNeeded && before.freeRatio >= thresholdRaw);
  let vacuumResult: ReturnType<typeof vacuumDatabase> | null = null;

  if (shouldVacuum) {
    if (activeJobs.length > 0) {
      throw new Error(`VACUUM refused while jobs are active: ${activeJobs.join(', ')}`);
    }
    const filesystem = statfsSync(dirname(databasePath));
    const availableBytes = filesystem.bavail * filesystem.bsize;
    const databaseBytes = statSync(databasePath).size;
    const requiredBytes = Math.ceil(databaseBytes * 1.1);
    if (availableBytes < requiredBytes) {
      throw new Error(
        `VACUUM needs approximately ${formatBytes(requiredBytes)} free, only ${formatBytes(availableBytes)} available`,
      );
    }
    vacuumResult = vacuumDatabase(db);
  }

  const output = {
    databasePath,
    activeJobs,
    optimization,
    checkpoint,
    vacuumRequested: vacuum || vacuumIfNeeded,
    vacuumSkipped: vacuumIfNeeded && !shouldVacuum,
    threshold: thresholdRaw,
    vacuum: vacuumResult,
    after: getDatabaseSpaceUsage(db),
  };
  if (json) {
    console.log(JSON.stringify(output, null, 2));
  } else {
    console.log(`Database:   ${databasePath}`);
    console.log(`Optimize:   ${optimization.durationMs}ms`);
    console.log(`Checkpoint: ${checkpoint.durationMs}ms, ${checkpoint.checkpointedFrames}/${checkpoint.logFrames} frames`);
    console.log(`Free pages: ${(before.freeRatio * 100).toFixed(1)}% (${formatBytes(before.freeBytes)})`);
    if (vacuumResult) {
      console.log(`VACUUM:     ${vacuumResult.durationMs}ms, ` +
        `${formatBytes(vacuumResult.before.totalBytes)} → ${formatBytes(vacuumResult.after.totalBytes)}`);
    } else if (vacuumIfNeeded) {
      console.log(`VACUUM:     skipped (threshold ${(thresholdRaw * 100).toFixed(1)}%)`);
    }
  }
} finally {
  db.close();
}
