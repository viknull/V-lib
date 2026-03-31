/**
 * Migration: move library_id from books → book_library_memberships
 *
 * Safe to run on existing databases. Idempotent.
 *
 * What it does:
 *   1. Creates book_library_memberships if missing
 *   2. Populates memberships from books.library_id (skipping duplicates)
 *   3. Drops the old library_id column from books
 *   4. Removes outdated library_id-dependent indexes
 *   5. Creates new indexes
 *
 * Run: npx tsx scripts/migrate-library-memberships.ts
 */

import Database from 'better-sqlite3';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const dbPath = join(__dirname, '..', 'data', 'library.db');

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = OFF'); // needed while restructuring

const sqliteVersion = (db.prepare('SELECT sqlite_version() as v').get() as { v: string }).v;
console.log(`SQLite ${sqliteVersion}  |  DB: ${dbPath}\n`);

// ─── Check current state ──────────────────────────────────────────────────────

const hasLibraryIdCol = (db.prepare(`
  SELECT COUNT(*) as n FROM pragma_table_info('books') WHERE name = 'library_id'
`).get() as { n: number }).n > 0;

const hasMembershipsTable = (db.prepare(`
  SELECT COUNT(*) as n FROM sqlite_master WHERE type='table' AND name='book_library_memberships'
`).get() as { n: number }).n > 0;

if (!hasLibraryIdCol && hasMembershipsTable) {
  console.log('✓ Already migrated — nothing to do.');
  db.close();
  process.exit(0);
}

// ─── Step 1: Create book_library_memberships ──────────────────────────────────

if (!hasMembershipsTable) {
  console.log('Creating book_library_memberships...');
  db.exec(`
    CREATE TABLE book_library_memberships (
      book_id    INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
      is_primary INTEGER NOT NULL DEFAULT 1,
      added_at   INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY (book_id, library_id)
    )
  `);
  console.log('  ✓ Table created');
} else {
  console.log('  ✓ book_library_memberships already exists');
}

// ─── Step 2: Populate memberships from books.library_id ──────────────────────

if (hasLibraryIdCol) {
  console.log('Populating memberships from books.library_id...');
  const inserted = db.prepare(`
    INSERT OR IGNORE INTO book_library_memberships (book_id, library_id)
    SELECT id, library_id FROM books
    WHERE library_id IS NOT NULL
  `).run().changes;
  console.log(`  ✓ ${inserted.toLocaleString()} rows inserted`);
} else {
  console.log('  ✓ library_id column already gone — skipping populate');
}

// ─── Step 3: Drop library_id from books via table rebuild ────────────────────
// SQLite cannot DROP COLUMN when the column appears in a FOREIGN KEY constraint
// inside the same table DDL, so we rebuild the table manually.

if (hasLibraryIdCol) {
  console.log('Rebuilding books table to remove library_id...');

  // Drop all user-created indexes on books first (can't rename table with indexes in some setups)
  const bookIndexes = (db.prepare(
    `SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='books' AND sql IS NOT NULL`
  ).all() as { name: string }[]).map(r => r.name);

  for (const idx of bookIndexes) {
    db.exec(`DROP INDEX IF EXISTS ${idx}`);
    console.log(`  dropped index ${idx}`);
  }

  // Create new table without library_id
  db.exec(`
    CREATE TABLE books_new (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      title             TEXT NOT NULL,
      author            TEXT,
      year              INTEGER,
      description       TEXT,
      isbn              TEXT,
      subjects          TEXT,
      date_added        INTEGER,
      cover_path        TEXT,
      rating            INTEGER DEFAULT 0,
      rating_count      INTEGER,
      age_restriction   INTEGER DEFAULT 0,
      language_id       INTEGER REFERENCES enum_languages(id),
      publisher_id      INTEGER REFERENCES enum_publishers(id),
      pages             INTEGER,
      data_quality      INTEGER DEFAULT 0,
      primary_source_id INTEGER REFERENCES sources(id),
      created_at        INTEGER DEFAULT (unixepoch()),
      updated_at        INTEGER DEFAULT (unixepoch()),
      deleted_at        INTEGER
    )
  `);

  // Copy data (all columns except library_id)
  const copied = db.prepare(`
    INSERT INTO books_new (
      id, title, author, year, description, isbn, subjects,
      date_added, cover_path, rating, rating_count, age_restriction,
      language_id, publisher_id, pages, data_quality, primary_source_id,
      created_at, updated_at, deleted_at
    )
    SELECT
      id, title, author, year, description, isbn, subjects,
      date_added, cover_path, rating, rating_count, age_restriction,
      language_id, publisher_id, pages, data_quality, primary_source_id,
      created_at, updated_at, deleted_at
    FROM books
  `).run().changes;
  console.log(`  ✓ Copied ${copied.toLocaleString()} books`);

  db.exec(`DROP TABLE books`);
  db.exec(`ALTER TABLE books_new RENAME TO books`);
  console.log('  ✓ library_id removed from books');
}

// ─── Step 4: Create indexes ───────────────────────────────────────────────────

console.log('Ensuring indexes...');

const newIndexes: [string, string][] = [
  ['idx_blm_library', `CREATE INDEX IF NOT EXISTS idx_blm_library ON book_library_memberships(library_id, book_id)`],
  ['idx_blm_book',    `CREATE INDEX IF NOT EXISTS idx_blm_book ON book_library_memberships(book_id)`],
  ['idx_books_active_updated',   `CREATE INDEX IF NOT EXISTS idx_books_active_updated ON books(updated_at) WHERE deleted_at IS NULL`],
  ['idx_books_active_dateadded', `CREATE INDEX IF NOT EXISTS idx_books_active_dateadded ON books(date_added) WHERE deleted_at IS NULL`],
  ['idx_books_active_title',     `CREATE INDEX IF NOT EXISTS idx_books_active_title ON books(title) WHERE deleted_at IS NULL`],
  ['idx_books_active_author',    `CREATE INDEX IF NOT EXISTS idx_books_active_author ON books(author, title) WHERE deleted_at IS NULL`],
];

for (const [name, sql] of newIndexes) {
  db.exec(sql);
  console.log(`  ✓ ${name}`);
}

// ─── Step 5: ANALYZE ─────────────────────────────────────────────────────────

db.exec('ANALYZE');
db.pragma('foreign_keys = ON');

const memberCount = (db.prepare('SELECT COUNT(*) as n FROM book_library_memberships').get() as { n: number }).n;
const bookCount   = (db.prepare('SELECT COUNT(*) as n FROM books').get() as { n: number }).n;

console.log('\n' + '='.repeat(50));
console.log('Migration complete');
console.log('='.repeat(50));
console.log(`  Books:               ${bookCount.toLocaleString()}`);
console.log(`  Library memberships: ${memberCount.toLocaleString()}`);

db.close();
