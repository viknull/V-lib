import Database from 'better-sqlite3';
import { existsSync, statSync } from 'fs';
import { resolve } from 'path';
import { inspectDatabaseHealth } from '../src/libs/databaseHealth';

function optionValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const json = process.argv.includes('--json');
const checkIntegrity = process.argv.includes('--integrity');
const databasePath = resolve(
  optionValue('--db') || process.env.DATABASE_PATH || 'data/library.db',
);

if (!existsSync(databasePath)) {
  console.error(`Database does not exist: ${databasePath}`);
  process.exit(2);
}

const db = new Database(databasePath, { readonly: true, fileMustExist: true });
try {
  const report = inspectDatabaseHealth(db, { checkIntegrity });
  const databaseBytes = statSync(databasePath).size;
  const walPath = `${databasePath}-wal`;
  const walBytes = existsSync(walPath) ? statSync(walPath).size : 0;
  const freeBytes = report.freePages * report.pageSize;
  const output = { databasePath, databaseBytes, walBytes, freeBytes, ...report };

  if (json) {
    console.log(JSON.stringify(output, null, 2));
  } else {
    console.log(`Database: ${databasePath}`);
    console.log(`Schema:   v${report.userVersion} (expected v${report.expectedVersion})`);
    console.log(`Books:    ${report.activeBooks.toLocaleString()} active / ${report.totalBooks.toLocaleString()} total`);
    console.log(`FTS:      ${report.ftsBooks == null ? 'unavailable' : report.ftsBooks.toLocaleString()}`);
    console.log(`Size:     ${(databaseBytes / 1024 / 1024).toFixed(1)} MiB`);
    console.log(`Free:     ${(freeBytes / 1024 / 1024).toFixed(1)} MiB`);
    console.log(`WAL:      ${(walBytes / 1024 / 1024).toFixed(1)} MiB`);

    if (report.issues.length === 0) {
      console.log('Health:   OK');
    } else {
      console.log('');
      for (const issue of report.issues) {
        console.log(`[${issue.severity.toUpperCase()}] ${issue.code}: ${issue.message}`);
      }
    }
  }

  if (report.issues.some((issue) => issue.severity === 'error')) process.exitCode = 1;
} finally {
  db.close();
}
