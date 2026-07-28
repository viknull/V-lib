/**
 * Migration V2: Universal import system
 *
 * New tables: sources, book_files, book_source_inpx, book_source_flib,
 *             book_source_libgen, book_source_catalog, import_jobs, enum_publishers
 *
 * Data migration: books.inpx_* → book_source_inpx, books file fields → book_files
 *
 * Run: npx tsx scripts/migrate-v2.ts
 */

import Database from 'better-sqlite3';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { existsSync, copyFileSync } from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');
const dataDir = join(rootDir, 'data');
const dbPath = join(dataDir, 'library.db');

if (!existsSync(dbPath)) {
  console.error(`Database not found: ${dbPath}`);
  console.error('Run "npm run db:migrate" first to create the initial schema.');
  process.exit(1);
}

// Backup before migration
const backupPath = join(dataDir, `library.db.backup-v2-${Date.now()}`);
console.log(`Creating backup: ${backupPath}`);
copyFileSync(dbPath, backupPath);

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('cache_size = -64000');
db.pragma('temp_store = MEMORY');
db.pragma('foreign_keys = OFF'); // OFF during migration

const sqliteVersion = (db.prepare('SELECT sqlite_version() as v').get() as { v: string }).v;
console.log(`SQLite version: ${sqliteVersion}`);
console.log('Running V2 migration...\n');

function columnExists(table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return cols.some(c => c.name === column);
}

function tableExists(table: string): boolean {
  const result = db.prepare(
    `SELECT name FROM sqlite_master WHERE type='table' AND name=?`
  ).get(table);
  return !!result;
}

// ─── 1. Create sources table ────────────────────────────────────────────────

if (!tableExists('sources')) {
  console.log('Creating table: sources');
  db.exec(`
    CREATE TABLE sources (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      type           TEXT NOT NULL,
      name           TEXT NOT NULL,
      config         TEXT NOT NULL DEFAULT '{}',
      status         TEXT NOT NULL DEFAULT 'active',
      total_books    INTEGER NOT NULL DEFAULT 0,
      last_sync_at   INTEGER,
      last_error     TEXT,
      created_at     INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `);
  db.exec(`CREATE INDEX idx_sources_type ON sources(type)`);
  db.exec(`CREATE INDEX idx_sources_status ON sources(status)`);
}

// ─── 2. Create book_files table ─────────────────────────────────────────────

if (!tableExists('book_files')) {
  console.log('Creating table: book_files');
  db.exec(`
    CREATE TABLE book_files (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id     INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      source_id   INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      format      TEXT NOT NULL,
      file_path   TEXT NOT NULL,
      file_size   INTEGER,
      md5         TEXT,
      file_mtime  INTEGER,
      is_primary  INTEGER NOT NULL DEFAULT 0,
      created_at  INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `);
  db.exec(`CREATE INDEX idx_bf_book ON book_files(book_id)`);
  db.exec(`CREATE INDEX idx_bf_md5 ON book_files(md5) WHERE md5 IS NOT NULL`);
  db.exec(`CREATE INDEX idx_bf_source ON book_files(source_id)`);
  db.exec(`CREATE INDEX idx_bf_path ON book_files(file_path)`);
}

// ─── 3. Create book_source_* tables ─────────────────────────────────────────

if (!tableExists('book_source_inpx')) {
  console.log('Creating table: book_source_inpx');
  db.exec(`
    CREATE TABLE book_source_inpx (
      book_id    INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      source_id  INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      lib_id     TEXT,
      folder     TEXT,
      filename   TEXT,
      inside_no  INTEGER,
      rate       INTEGER,
      record_hash TEXT,
      PRIMARY KEY (book_id, source_id)
    )
  `);
}

if (!tableExists('book_source_flib')) {
  console.log('Creating table: book_source_flib');
  db.exec(`
    CREATE TABLE book_source_flib (
      book_id        INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      source_id      INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      flib_id        INTEGER NOT NULL,
      avg_rate       REAL,
      rate_count     INTEGER,
      has_annotation INTEGER DEFAULT 0,
      PRIMARY KEY (book_id, source_id)
    )
  `);
  db.exec(`CREATE INDEX idx_bsf_flib_id ON book_source_flib(flib_id)`);
}

if (!tableExists('book_source_libgen')) {
  console.log('Creating table: book_source_libgen');
  db.exec(`
    CREATE TABLE book_source_libgen (
      book_id     INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      source_id   INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      libgen_id   INTEGER NOT NULL,
      libgen_md5  TEXT,
      topic_id    INTEGER,
      dpi         INTEGER,
      color       INTEGER,
      searchable  INTEGER,
      PRIMARY KEY (book_id, source_id)
    )
  `);
  db.exec(`CREATE INDEX idx_bsl_libgen_id ON book_source_libgen(libgen_id)`);
  db.exec(`CREATE INDEX idx_bsl_md5 ON book_source_libgen(libgen_md5) WHERE libgen_md5 IS NOT NULL`);
}

if (!tableExists('book_source_catalog')) {
  console.log('Creating table: book_source_catalog');
  db.exec(`
    CREATE TABLE book_source_catalog (
      book_id      INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      source_id    INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      catalog_id   INTEGER NOT NULL,
      match_score  REAL,
      match_method TEXT,
      PRIMARY KEY (source_id, catalog_id)
    )
  `);
  db.exec(`CREATE INDEX idx_bsc_book ON book_source_catalog(book_id)`);
}

// ─── 4. Create import_jobs table ────────────────────────────────────────────

if (!tableExists('import_jobs')) {
  console.log('Creating table: import_jobs');
  db.exec(`
    CREATE TABLE import_jobs (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      source_id       INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      status          TEXT NOT NULL DEFAULT 'pending',
      total_items     INTEGER NOT NULL DEFAULT 0,
      processed_items INTEGER NOT NULL DEFAULT 0,
      added           INTEGER NOT NULL DEFAULT 0,
      updated         INTEGER NOT NULL DEFAULT 0,
      duplicates      INTEGER NOT NULL DEFAULT 0,
      errors          INTEGER NOT NULL DEFAULT 0,
      error_log       TEXT,
      started_at      INTEGER,
      completed_at    INTEGER,
      created_at      INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `);
  db.exec(`CREATE INDEX idx_ij_source ON import_jobs(source_id, status)`);
}

// ─── 5. Create enum_publishers table ────────────────────────────────────────

if (!tableExists('enum_publishers')) {
  console.log('Creating table: enum_publishers');
  db.exec(`
    CREATE TABLE enum_publishers (
      id   INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE
    )
  `);
}

// ─── 6. Add new columns to books ────────────────────────────────────────────

const newBookColumns = [
  { name: 'isbn', sql: 'ALTER TABLE books ADD COLUMN isbn TEXT' },
  { name: 'data_quality', sql: 'ALTER TABLE books ADD COLUMN data_quality INTEGER DEFAULT 0' },
  { name: 'primary_source_id', sql: 'ALTER TABLE books ADD COLUMN primary_source_id INTEGER REFERENCES sources(id)' },
  { name: 'rating_count', sql: 'ALTER TABLE books ADD COLUMN rating_count INTEGER' },
  { name: 'rating_source_id', sql: 'ALTER TABLE books ADD COLUMN rating_source_id INTEGER REFERENCES sources(id)' },
  { name: 'rating_is_manual', sql: 'ALTER TABLE books ADD COLUMN rating_is_manual INTEGER NOT NULL DEFAULT 0' },
  { name: 'rating_origin', sql: 'ALTER TABLE books ADD COLUMN rating_origin TEXT' },
  { name: 'rating_source_key', sql: 'ALTER TABLE books ADD COLUMN rating_source_key TEXT' },
  { name: 'publisher_id', sql: 'ALTER TABLE books ADD COLUMN publisher_id INTEGER REFERENCES enum_publishers(id)' },
  { name: 'pages', sql: 'ALTER TABLE books ADD COLUMN pages INTEGER' },
];

for (const col of newBookColumns) {
  if (!columnExists('books', col.name)) {
    console.log(`Adding column: books.${col.name}`);
    try { db.exec(col.sql); } catch {}
  }
}

// Add index for isbn dedup
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_isbn ON books(isbn) WHERE isbn IS NOT NULL`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_primary_source ON books(primary_source_id)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_data_quality ON books(data_quality)`);

// ─── 7. Add auto_rule to categories ────────────────────────────────────────

if (!columnExists('categories', 'auto_rule')) {
  console.log('Adding column: categories.auto_rule');
  try { db.exec(`ALTER TABLE categories ADD COLUMN auto_rule TEXT`); } catch {}
}

// ─── 8. Move inpx_inp_cache.source_id to reference sources instead of inpx_sources ──
// Keep inpx_inp_cache as-is for now, will be re-linked after source migration

// ─── 9. Data migration ─────────────────────────────────────────────────────

console.log('\n--- Data migration ---\n');

// 9.1 Migrate libraries with type/root_path → sources
{
  const libs = db.prepare(`
    SELECT id, name, slug, root_path, type FROM libraries WHERE root_path IS NOT NULL
  `).all() as any[];

  const existingSources = (db.prepare(`SELECT COUNT(*) as c FROM sources`).get() as { c: number }).c;

  if (existingSources === 0 && libs.length > 0) {
    console.log(`Migrating ${libs.length} libraries → sources (filesystem type)...`);
    const insertSource = db.prepare(`
      INSERT INTO sources (type, name, config, status, created_at)
      VALUES (?, ?, ?, 'active', unixepoch())
    `);

    for (const lib of libs) {
      if (lib.type === 'filesystem' && lib.root_path) {
        insertSource.run('filesystem', `Файлы: ${lib.name}`, JSON.stringify({
          root_path: lib.root_path,
          recursive: true,
        }));
      }
    }
  }

  // 9.2 Migrate inpx_sources → sources
  if (tableExists('inpx_sources')) {
    const inpxSources = db.prepare(`SELECT * FROM inpx_sources`).all() as any[];
    if (inpxSources.length > 0 && existingSources === 0) {
      console.log(`Migrating ${inpxSources.length} inpx_sources → sources...`);
      const insertSource = db.prepare(`
        INSERT INTO sources (id, type, name, config, status, total_books, last_sync_at, created_at)
        VALUES (?, 'inpx', ?, ?, 'active', ?, ?, ?)
      `);

      // Use high IDs to avoid collisions with filesystem sources
      const baseId = 1000;
      for (const src of inpxSources) {
        const config = JSON.stringify({
          inpx_file: src.inpx_file,
          archives_path: src.archives_path,
          library_id: src.library_id,
        });
        const syncAt = src.last_imported_at ? Math.floor(new Date(src.last_imported_at).getTime() / 1000) : null;
        const createdAt = src.created_at ? Math.floor(new Date(src.created_at).getTime() / 1000) : Math.floor(Date.now() / 1000);
        insertSource.run(baseId + src.id, src.name, config, src.total_books || 0, syncAt, createdAt);
      }
    }
  }
}

// 9.3 Migrate book file data from books → book_files
{
  const bookFileCount = (db.prepare(`SELECT COUNT(*) as c FROM book_files`).get() as { c: number }).c;
  const bookCount = (db.prepare(`SELECT COUNT(*) as c FROM books`).get() as { c: number }).c;

  if (bookFileCount === 0 && bookCount > 0 && columnExists('books', 'file_path')) {
    console.log(`Migrating ${bookCount} book files → book_files...`);

    // Ensure at least one source exists for orphan files
    const defaultSourceId = (db.prepare(`SELECT id FROM sources LIMIT 1`).get() as { id: number } | undefined)?.id;
    let fallbackSourceId = defaultSourceId;
    if (!fallbackSourceId) {
      const r = db.prepare(`
        INSERT INTO sources (type, name, config, status, created_at)
        VALUES ('filesystem', 'Legacy import', '{"root_path":"data/books"}', 'active', unixepoch())
      `).run();
      fallbackSourceId = r.lastInsertRowid as number;
    }

    const BATCH = 5000;
    let lastId = 0;
    let migrated = 0;

    const insertFile = db.prepare(`
      INSERT INTO book_files (book_id, source_id, format, file_path, file_size, md5, file_mtime, is_primary, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);

    while (true) {
      const rows = db.prepare(`
        SELECT id, format, file_path, file_size, hash, file_mtime, inpx_source_id, created_at
        FROM books WHERE id > ? ORDER BY id LIMIT ?
      `).all(lastId, BATCH) as any[];

      if (rows.length === 0) break;

      db.transaction(() => {
        for (const row of rows) {
          // Determine source_id: if inpx_source_id set, map to new source
          let sourceId = fallbackSourceId!;
          if (row.inpx_source_id) {
            const mapped = db.prepare(`SELECT id FROM sources WHERE id = ?`).get(1000 + row.inpx_source_id) as { id: number } | undefined;
            if (mapped) sourceId = mapped.id;
          }

          const createdAt = typeof row.created_at === 'string'
            ? Math.floor(new Date(row.created_at).getTime() / 1000)
            : (row.created_at || Math.floor(Date.now() / 1000));

          insertFile.run(
            row.id,
            sourceId,
            (row.format || 'FB2').toLowerCase(),
            row.file_path,
            row.file_size || null,
            row.hash || null,  // existing hash as md5 (will be recalculated)
            row.file_mtime || null,
            createdAt,
          );
        }
      })();

      lastId = rows[rows.length - 1].id;
      migrated += rows.length;
      if (migrated % 50000 === 0 || migrated === bookCount) {
        console.log(`  ... ${migrated}/${bookCount} files migrated`);
      }
    }
    console.log(`  Migrated ${migrated} book files`);
  }
}

// 9.4 Migrate INPX-specific data from books → book_source_inpx
{
  const bsiCount = (db.prepare(`SELECT COUNT(*) as c FROM book_source_inpx`).get() as { c: number }).c;

  if (bsiCount === 0 && columnExists('books', 'inpx_source_id')) {
    const inpxBooks = (db.prepare(
      `SELECT COUNT(*) as c FROM books WHERE inpx_source_id IS NOT NULL`
    ).get() as { c: number }).c;

    if (inpxBooks > 0) {
      console.log(`Migrating ${inpxBooks} INPX book links → book_source_inpx...`);

      const BATCH = 5000;
      let lastId = 0;
      let migrated = 0;

      // Need to read inpx_folder from enum_inpx_folders
      const insertBsi = db.prepare(`
        INSERT OR IGNORE INTO book_source_inpx (book_id, source_id, lib_id, folder, filename, inside_no, rate)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);

      while (true) {
        const rows = db.prepare(`
          SELECT b.id, b.inpx_source_id, b.inpx_lib_id, b.inpx_filename, b.inpx_inside_no, b.inpx_rate,
                 eif.name as inpx_folder_name
          FROM books b
          LEFT JOIN enum_inpx_folders eif ON eif.id = b.inpx_folder_id
          WHERE b.inpx_source_id IS NOT NULL AND b.id > ?
          ORDER BY b.id LIMIT ?
        `).all(lastId, BATCH) as any[];

        if (rows.length === 0) break;

        db.transaction(() => {
          for (const row of rows) {
            const sourceId = 1000 + row.inpx_source_id;
            insertBsi.run(
              row.id,
              sourceId,
              row.inpx_lib_id || null,
              row.inpx_folder_name || null,
              row.inpx_filename || null,
              row.inpx_inside_no || null,
              row.inpx_rate || null,
            );
          }
        })();

        lastId = rows[rows.length - 1].id;
        migrated += rows.length;
      }
      console.log(`  Migrated ${migrated} INPX links`);
    }
  }
}

// 9.5 Normalize publishers: books.publisher → enum_publishers + books.publisher_id
{
  const pubCount = (db.prepare(`SELECT COUNT(*) as c FROM enum_publishers`).get() as { c: number }).c;
  if (pubCount === 0 && columnExists('books', 'publisher')) {
    const booksWithPub = (db.prepare(
      `SELECT COUNT(*) as c FROM books WHERE publisher IS NOT NULL AND publisher != ''`
    ).get() as { c: number }).c;

    if (booksWithPub > 0) {
      console.log(`Normalizing ${booksWithPub} publisher values → enum_publishers...`);
      db.exec(`INSERT OR IGNORE INTO enum_publishers (name) SELECT DISTINCT publisher FROM books WHERE publisher IS NOT NULL AND publisher != ''`);
      db.exec(`UPDATE books SET publisher_id = (SELECT id FROM enum_publishers WHERE name = books.publisher) WHERE publisher IS NOT NULL AND publisher != ''`);
      const total = (db.prepare(`SELECT COUNT(*) as c FROM enum_publishers`).get() as { c: number }).c;
      console.log(`  Created ${total} publisher entries`);
    }
  }
}

// 9.6 Migrate page_count → pages
{
  if (columnExists('books', 'page_count') && columnExists('books', 'pages')) {
    const needsMigration = (db.prepare(
      `SELECT COUNT(*) as c FROM books WHERE page_count IS NOT NULL AND pages IS NULL`
    ).get() as { c: number }).c;
    if (needsMigration > 0) {
      console.log(`Migrating ${needsMigration} page_count → pages...`);
      db.exec(`UPDATE books SET pages = page_count WHERE page_count IS NOT NULL AND pages IS NULL`);
    }
  }
}

// ─── 10. Recreate inpx_inp_cache with FK to sources table ────────────────────

// The original inpx_inp_cache has FK to inpx_sources(id), but we now use sources table.
// Recreate with correct FK.
if (tableExists('inpx_inp_cache')) {
  // Check if FK still points to inpx_sources
  const fkInfo = db.prepare(`PRAGMA foreign_key_list(inpx_inp_cache)`).all() as any[];
  const needsRecreate = fkInfo.some((fk: any) => fk.table === 'inpx_sources');

  if (needsRecreate) {
    console.log('Recreating inpx_inp_cache with FK to sources table...');
    db.pragma('foreign_keys = OFF');

    db.transaction(() => {
      // Save existing data with remapped source_id
      db.exec(`
        CREATE TABLE inpx_inp_cache_new (
          id               INTEGER PRIMARY KEY AUTOINCREMENT,
          source_id        INTEGER NOT NULL,
          inp_filename     TEXT NOT NULL,
          content_hash     TEXT NOT NULL,
          book_count       INTEGER DEFAULT 0,
          entry_path       TEXT,
          entry_crc32      INTEGER,
          compressed_size  INTEGER,
          uncompressed_size INTEGER,
          pipeline_version INTEGER NOT NULL DEFAULT 0,
          structure_hash   TEXT,
          status           TEXT NOT NULL DEFAULT 'completed',
          error_count      INTEGER NOT NULL DEFAULT 0,
          last_job_id      INTEGER,
          last_imported_at TEXT,
          UNIQUE(source_id, inp_filename),
          FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
        )
      `);

      // Copy data, remapping source_id (+1000 for old inpx_sources ids)
      db.exec(`
        INSERT INTO inpx_inp_cache_new (id, source_id, inp_filename, content_hash, book_count, last_imported_at)
        SELECT id,
               CASE WHEN source_id < 1000 THEN source_id + 1000 ELSE source_id END,
               inp_filename, content_hash, book_count, last_imported_at
        FROM inpx_inp_cache
      `);

      db.exec(`DROP TABLE inpx_inp_cache`);
      db.exec(`ALTER TABLE inpx_inp_cache_new RENAME TO inpx_inp_cache`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_inpx_inp_cache_source_id ON inpx_inp_cache(source_id)`);
    })();

    db.pragma('foreign_keys = ON');
    console.log('  inpx_inp_cache recreated with FK to sources');
  }
}

// ─── 10b. Make books.library_id nullable (books now use books_to_categories) ──

{
  // Check if library_id has a NOT NULL constraint or default that causes FK issues
  // In the new model, library_id is no longer the primary way to assign books.
  // Make it nullable with no default so imports don't require a valid library_id.
  const cols = db.prepare(`PRAGMA table_info(books)`).all() as any[];
  const libCol = cols.find((c: any) => c.name === 'library_id');
  if (libCol && libCol.dflt_value === '1') {
    console.log('Making books.library_id nullable (no default)...');
    // SQLite ALTER TABLE can't change defaults, but we can set existing default=1 values to NULL
    // for books that have no real library assignment
    // For now, just ensure library_id=1 exists so the default doesn't break FK
    const lib1 = db.prepare(`SELECT id FROM libraries WHERE id = 1`).get();
    if (!lib1) {
      // Library 1 doesn't exist — set all library_id to NULL to avoid FK issues
      // This requires recreating the table without the NOT NULL constraint
      // For simplicity, just insert a placeholder library or use the first available
      const firstLib = db.prepare(`SELECT id FROM libraries ORDER BY id LIMIT 1`).get() as { id: number } | undefined;
      if (firstLib) {
        console.log(`  Setting books.library_id default to first library (id=${firstLib.id})`);
        db.exec(`UPDATE books SET library_id = ${firstLib.id} WHERE library_id = 1`);
      }
    }
  }
}

// ─── 11. Recreate books table without old columns ───────────────────────────
//
// ALTER TABLE DROP COLUMN cannot remove columns with UNIQUE constraints (e.g. hash).
// We must recreate the table entirely to remove them.

console.log('\n--- Cleanup ---\n');

// Columns that should NOT exist in the new books table
const OLD_COLUMNS = new Set([
  'hash', 'user_id', 'format', 'file_path', 'file_size', 'file_mtime',
  'original_filename', 'published_date', 'date_written',
  'is_exclusive', 'views', 'likes', 'page_count',
  'inpx_source_id', 'inpx_lib_id', 'inpx_filename', 'inpx_inside_no',
  'inpx_rate', 'inpx_folder_id', 'inpx_source_name', 'inpx_folder',
  'authors', 'genres', 'keywords', 'series', 'language', 'publisher',
]);

{
  const cols = db.prepare(`PRAGMA table_info(books)`).all() as { name: string }[];
  const hasOldCols = cols.some(c => OLD_COLUMNS.has(c.name));

  if (hasOldCols) {
    console.log('Recreating books table without legacy columns...');

    // Determine which columns to keep
    const keepCols = cols.filter(c => !OLD_COLUMNS.has(c.name)).map(c => c.name);
    console.log(`  Keeping columns: ${keepCols.join(', ')}`);
    console.log(`  Dropping columns: ${cols.filter(c => OLD_COLUMNS.has(c.name)).map(c => c.name).join(', ')}`);

    db.pragma('foreign_keys = OFF');

    db.transaction(() => {
      // Drop all indexes on books first
      const indexes = db.prepare(`
        SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='books' AND name NOT LIKE 'sqlite_%'
      `).all() as { name: string }[];
      for (const idx of indexes) {
        db.exec(`DROP INDEX IF EXISTS "${idx.name}"`);
      }

      // Create new table with clean schema
      db.exec(`
        CREATE TABLE books_v3 (
          id               INTEGER PRIMARY KEY AUTOINCREMENT,
          library_id       INTEGER DEFAULT 1,
          title            TEXT NOT NULL,
          author           TEXT,
          year             INTEGER,
          description      TEXT,
          isbn             TEXT,
          subjects         TEXT,
          tags             TEXT,
          date_added       INTEGER,
          cover_path       TEXT,
          rating           REAL,
          rating_count     INTEGER,
          rating_source_id INTEGER REFERENCES sources(id),
          rating_is_manual INTEGER NOT NULL DEFAULT 0,
          rating_origin    TEXT,
          rating_source_key TEXT,
          age_restriction  INTEGER DEFAULT 0,
          series_id        INTEGER REFERENCES enum_series(id),
          series_index     INTEGER,
          language_id      INTEGER REFERENCES enum_languages(id),
          publisher_id     INTEGER REFERENCES enum_publishers(id),
          pages            INTEGER,
          data_quality     INTEGER DEFAULT 0,
          primary_source_id INTEGER REFERENCES sources(id),
          created_at       INTEGER DEFAULT (unixepoch()),
          updated_at       INTEGER DEFAULT (unixepoch()),
          deleted_at       INTEGER,
          FOREIGN KEY (library_id) REFERENCES libraries(id)
        )
      `);

      // Copy data — only columns that exist in both old and new
      const newCols = db.prepare(`PRAGMA table_info(books_v3)`).all() as { name: string }[];
      const newColNames = new Set(newCols.map(c => c.name));
      const copyColNames = keepCols.filter(c => newColNames.has(c));

      // Handle timestamp conversion: old schema used DATETIME strings, new uses INTEGER
      const selectExprs = copyColNames.map(c => {
        if ((c === 'created_at' || c === 'updated_at' || c === 'deleted_at')) {
          // Try to convert string timestamps to unix epoch
          return `CASE
            WHEN typeof(${c}) = 'text' THEN CAST(strftime('%s', ${c}) AS INTEGER)
            ELSE ${c}
          END AS ${c}`;
        }
        return c;
      });

      const insertCols = copyColNames.join(', ');
      const selectExprStr = selectExprs.join(', ');

      db.exec(`INSERT INTO books_v3 (${insertCols}) SELECT ${selectExprStr} FROM books`);

      db.exec(`DROP TABLE books`);
      db.exec(`ALTER TABLE books_v3 RENAME TO books`);
    })();

    db.pragma('foreign_keys = ON');
    console.log('  Books table recreated successfully');
  } else {
    console.log('Books table already clean — no legacy columns found');
  }
}

// Remove old indexes that may reference dropped columns
const indexesToDrop = [
  'idx_books_inpx_source_id', 'idx_books_inpx_lib_id',
  'idx_books_inpx_folder', 'idx_books_inpx_folder_id',
  'idx_books_file_path', 'idx_books_user', 'idx_books_hash',
  'idx_books_author', 'idx_books_series',
];
for (const idx of indexesToDrop) {
  db.exec(`DROP INDEX IF EXISTS ${idx}`);
}

// Remove root_path and type from libraries (moved to sources)
if (columnExists('libraries', 'root_path')) {
  console.log('  Dropping libraries.root_path');
  try { db.exec(`ALTER TABLE libraries DROP COLUMN root_path`); } catch {}
}
if (columnExists('libraries', 'type')) {
  console.log('  Dropping libraries.type');
  try { db.exec(`ALTER TABLE libraries DROP COLUMN type`); } catch {}
}

// ─── 12. Create new indexes ─────────────────────────────────────────────────

console.log('\nCreating optimized indexes...');

// FK indexes
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_library ON books(library_id, deleted_at)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_series_id ON books(series_id)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_language_id ON books(language_id)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_publisher_id ON books(publisher_id)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_primary_source ON books(primary_source_id)`);

// Partial index for active books
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_active ON books(id) WHERE deleted_at IS NULL`);

// ISBN dedup
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_isbn ON books(isbn) WHERE isbn IS NOT NULL`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_data_quality ON books(data_quality)`);

// Covering indexes for book list (common query patterns)
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_list_by_date ON books(date_added DESC, id) WHERE deleted_at IS NULL`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_list_by_title ON books(title, id) WHERE deleted_at IS NULL`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_list_by_year ON books(year DESC, id) WHERE deleted_at IS NULL`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_active_updated ON books(library_id, updated_at) WHERE deleted_at IS NULL`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_active_dateadded ON books(library_id, date_added) WHERE deleted_at IS NULL`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_active_title ON books(library_id, title) WHERE deleted_at IS NULL`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_active_author ON books(library_id, author, title) WHERE deleted_at IS NULL`);

// ─── 13. Rebuild FTS if needed ──────────────────────────────────────────────

// FTS5 content table references may be stale after column drops
// Rebuild it
console.log('Rebuilding FTS5 index...');
try {
  db.exec(`INSERT INTO books_fts(books_fts) VALUES('rebuild')`);
} catch {
  console.log('  FTS rebuild skipped (may need manual rebuild)');
}

// ─── 14. Optimize ───────────────────────────────────────────────────────────

db.pragma('foreign_keys = ON');

console.log('Running VACUUM...');
db.exec('VACUUM');

console.log('Running ANALYZE...');
db.exec('ANALYZE');

// ─── Done ───────────────────────────────────────────────────────────────────

// ─── library_filter_cache ────────────────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS library_filter_cache (
    library_id    INTEGER PRIMARY KEY,
    genres_json   TEXT NOT NULL DEFAULT '[]',
    author_count  INTEGER NOT NULL DEFAULT 0,
    series_count  INTEGER NOT NULL DEFAULT 0,
    tag_count     INTEGER NOT NULL DEFAULT 0,
    book_count    INTEGER NOT NULL DEFAULT 0,
    computed_at   INTEGER NOT NULL DEFAULT 0
  )
`);
console.log('Created library_filter_cache table');

const stats = {
  sources: (db.prepare(`SELECT COUNT(*) as c FROM sources`).get() as { c: number }).c,
  books: (db.prepare(`SELECT COUNT(*) as c FROM books`).get() as { c: number }).c,
  bookFiles: (db.prepare(`SELECT COUNT(*) as c FROM book_files`).get() as { c: number }).c,
  bookSourceInpx: (db.prepare(`SELECT COUNT(*) as c FROM book_source_inpx`).get() as { c: number }).c,
  publishers: (db.prepare(`SELECT COUNT(*) as c FROM enum_publishers`).get() as { c: number }).c,
  importJobs: (db.prepare(`SELECT COUNT(*) as c FROM import_jobs`).get() as { c: number }).c,
};

console.log('\n' + '='.repeat(60));
console.log('V2 Migration completed successfully!');
console.log('='.repeat(60));
console.log(`  Sources:           ${stats.sources}`);
console.log(`  Books:             ${stats.books}`);
console.log(`  Book files:        ${stats.bookFiles}`);
console.log(`  INPX links:        ${stats.bookSourceInpx}`);
console.log(`  Publishers:        ${stats.publishers}`);
console.log(`  Import jobs:       ${stats.importJobs}`);
console.log(`  Database:          ${dbPath}`);
console.log(`  Backup:            ${backupPath}`);

db.close();
