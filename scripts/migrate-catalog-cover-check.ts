/**
 * Migration: Add cover_found column to book_source_catalog.
 *
 * cover_found (nullable INTEGER) tracks per-source cover existence:
 *   NULL = not yet checked
 *   0    = checked, cover not found
 *   1    = checked, cover exists
 *
 * This allows the /api/covers/[hash] route to skip confirmed-empty sources
 * and go directly to the confirmed-found source on subsequent requests,
 * avoiding repeated archive scans across 1M+ books.
 *
 * Run: npx tsx scripts/migrate-catalog-cover-check.ts
 */

import Database from 'better-sqlite3';
import path from 'path';

const DB_PATH = path.resolve(process.cwd(), 'data/library.db');
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');

console.log('=== migrate-catalog-cover-check ===');

// ─── Step 1: Add column if missing ──────────────────────────────────────────

const cols = db.prepare(`PRAGMA table_info(book_source_catalog)`).all() as { name: string }[];

if (!cols.length) {
  console.log('Table book_source_catalog does not exist — nothing to migrate.');
  db.close();
  process.exit(0);
}

const hasCoverFound = cols.some(c => c.name === 'cover_found');

if (!hasCoverFound) {
  console.log('Adding cover_found column to book_source_catalog...');
  db.exec(`ALTER TABLE book_source_catalog ADD COLUMN cover_found INTEGER`);
  console.log('  ✓ column added (NULL = unchecked, 0 = not found, 1 = found)');
} else {
  console.log('cover_found column already exists');
}

// ─── Step 2: Add index if missing ───────────────────────────────────────────

const indexes = db.prepare(
  `SELECT name FROM sqlite_master WHERE type='index' AND name='idx_bsc_cover_found'`
).all();

if (!indexes.length) {
  console.log('Creating index idx_bsc_cover_found...');
  db.exec(`CREATE INDEX idx_bsc_cover_found ON book_source_catalog(book_id, cover_found)`);
  console.log('  ✓ index created');
} else {
  console.log('Index idx_bsc_cover_found already exists');
}

// ─── Done ────────────────────────────────────────────────────────────────────

const total = (db.prepare(`SELECT COUNT(*) as c FROM book_source_catalog`).get() as { c: number }).c;
console.log(`\nDone. book_source_catalog has ${total} rows (all cover_found = NULL, pending first check).`);

db.close();
