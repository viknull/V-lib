/**
 * CLI migration runner.
 *
 * Applies all pending schema migrations to the existing database.
 * Safe to run multiple times — already-applied migrations are skipped.
 *
 * Run: npx tsx scripts/db-migrate.ts
 */

import Database from 'better-sqlite3';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { existsSync } from 'fs';
import { registerDbFunctions, runMigrations, CURRENT_DB_VERSION } from '../src/libs/migrations';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.DATABASE_PATH ?? join(__dirname, '..', 'data', 'library.db');

if (!existsSync(dbPath)) {
  console.error(`Database not found: ${dbPath}`);
  console.error('Run "npx tsx scripts/create-db.ts" to create a new database.');
  process.exit(1);
}

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = OFF'); // OFF during structural changes

const before = db.pragma('user_version', { simple: true }) as number;
console.log(`Database: ${dbPath}`);
console.log(`Schema version: v${before} → target v${CURRENT_DB_VERSION}`);

if (before >= CURRENT_DB_VERSION) {
  console.log('Already up to date.');
  db.close();
  process.exit(0);
}

registerDbFunctions(db);
runMigrations(db);

const after = db.pragma('user_version', { simple: true }) as number;
console.log(`\nDone. Schema version: v${after}`);

db.close();
