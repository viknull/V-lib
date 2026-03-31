/**
 * Migration: replace books.series_id / books.series_index with book_series junction table.
 *
 * Safe to run on existing databases. Idempotent.
 *
 * Steps:
 *   1. Create book_series if missing
 *   2. Populate book_series from existing books.series_id / books.series_index
 *   3. Drop old indexes that reference series_id
 *   4. DROP COLUMN series_id and series_index from books
 *   5. Create new indexes
 *
 * Run: npx tsx scripts/migrate-series-junction.ts
 */

import Database from 'better-sqlite3';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const dbPath = join(__dirname, '..', 'data', 'library.db');

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = OFF');

const sqliteVersion = (db.prepare('SELECT sqlite_version() as v').get() as { v: string }).v;
console.log(`SQLite ${sqliteVersion}  |  DB: ${dbPath}\n`);

// ─── 1. Create book_series table if missing ───────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS book_series (
    book_id      INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    series_id    INTEGER NOT NULL REFERENCES enum_series(id),
    series_index REAL,
    position     INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (book_id, series_id)
  )
`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_book_series_series ON book_series(series_id)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_book_series_book   ON book_series(book_id)`);
console.log('  ✓ book_series table and indexes ensured');

// ─── 2. Migrate data from books.series_id / books.series_index ───────────────

const cols = (db.prepare(`PRAGMA table_info(books)`).all() as { name: string }[]).map(r => r.name);

if (cols.includes('series_id')) {
  const migrated = db.prepare(`
    INSERT OR IGNORE INTO book_series (book_id, series_id, series_index, position)
    SELECT id, series_id, series_index, 1
    FROM books
    WHERE series_id IS NOT NULL
  `).run().changes;
  console.log(`  ✓ Migrated ${migrated} series links to book_series`);
} else {
  console.log('  ✓ series_id column already removed — skipping data migration');
}

// ─── 3. Drop old indexes referencing series_id ───────────────────────────────

const OLD_INDEXES = ['idx_books_series_id'];
for (const name of OLD_INDEXES) {
  try {
    db.exec(`DROP INDEX IF EXISTS ${name}`);
    console.log(`  ✓ Dropped index ${name}`);
  } catch (e: any) {
    console.log(`  ! Could not drop index ${name}: ${e.message}`);
  }
}

// ─── 4. Drop columns from books ──────────────────────────────────────────────

if (cols.includes('series_id')) {
  db.exec(`ALTER TABLE books DROP COLUMN series_id`);
  console.log('  ✓ Dropped books.series_id');
}
if (cols.includes('series_index')) {
  db.exec(`ALTER TABLE books DROP COLUMN series_index`);
  console.log('  ✓ Dropped books.series_index');
}

// ─── 5. Ensure active-books indexes (without series_id) are present ──────────

const NEW_INDEXES: [string, string][] = [
  ['idx_books_active_updated',   `CREATE INDEX IF NOT EXISTS idx_books_active_updated   ON books(updated_at) WHERE deleted_at IS NULL`],
  ['idx_books_active_dateadded', `CREATE INDEX IF NOT EXISTS idx_books_active_dateadded ON books(date_added) WHERE deleted_at IS NULL`],
  ['idx_books_active_title',     `CREATE INDEX IF NOT EXISTS idx_books_active_title     ON books(title) WHERE deleted_at IS NULL`],
  ['idx_books_active_author',    `CREATE INDEX IF NOT EXISTS idx_books_active_author    ON books(author, title) WHERE deleted_at IS NULL`],
  ['idx_books_active',           `CREATE INDEX IF NOT EXISTS idx_books_active ON books(id) WHERE deleted_at IS NULL`],
];
for (const [name, sql] of NEW_INDEXES) {
  db.exec(sql);
  console.log(`  ✓ Ensured index ${name}`);
}

db.pragma('foreign_keys = ON');
db.exec('ANALYZE');

// ─── Stats ────────────────────────────────────────────────────────────────────

const totalSeries  = (db.prepare(`SELECT COUNT(*) as n FROM enum_series`).get() as { n: number }).n;
const linkedBooks  = (db.prepare(`SELECT COUNT(DISTINCT book_id) as n FROM book_series`).get() as { n: number }).n;
const totalLinks   = (db.prepare(`SELECT COUNT(*) as n FROM book_series`).get() as { n: number }).n;
const multiSeries  = (db.prepare(`SELECT COUNT(*) as n FROM (SELECT book_id FROM book_series GROUP BY book_id HAVING COUNT(*) > 1)`).get() as { n: number }).n;

console.log('\n' + '='.repeat(50));
console.log('Migration complete');
console.log('='.repeat(50));
console.log(`  Total series:        ${totalSeries}`);
console.log(`  Books with series:   ${linkedBooks}`);
console.log(`  Total links:         ${totalLinks}`);
console.log(`  Books in 2+ series:  ${multiSeries}`);

db.close();
