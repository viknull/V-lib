import Database from 'better-sqlite3';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { statSync } from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const dbPath = join(__dirname, '..', 'data', 'library.db');

let dbSize: number;
try {
  dbSize = statSync(dbPath).size;
} catch {
  console.error(`ERROR: ${dbPath} not found`);
  process.exit(1);
}

const db = new Database(dbPath, { readonly: true });

const sqliteVersion = (db.prepare('SELECT sqlite_version() as v').get() as any).v;
const journalMode = (db.pragma('journal_mode') as any[])[0]?.journal_mode ?? '?';
const synchronous = (db.pragma('synchronous') as any[])[0]?.synchronous ?? '?';
const cacheSize = (db.pragma('cache_size') as any[])[0]?.cache_size ?? '?';
const pageSize = (db.pragma('page_size') as any[])[0]?.page_size ?? 4096;
const pageCount = (db.pragma('page_count') as any[])[0]?.page_count ?? 0;
const mmapSize = (db.pragma('mmap_size') as any[])[0]?.mmap_size ?? 0;

console.log('===================================');
console.log('  book-lib: Database Statistics');
console.log('===================================');
console.log();
console.log(`Database:       ${dbPath}`);
console.log(`Size:           ${(dbSize / 1048576).toFixed(1)} MB`);
console.log(`SQLite:         ${sqliteVersion}`);
console.log(`Journal mode:   ${journalMode}`);
console.log(`Synchronous:    ${synchronous}`);
console.log(`Page size:      ${pageSize}`);
console.log(`Page count:     ${pageCount}`);
console.log(`Cache size:     ${cacheSize}`);
console.log(`mmap_size:      ${(Number(mmapSize) / 1048576).toFixed(0)} MB`);

// ── Row counts ─────────────────────────────────────────────────────────────

console.log();
console.log('--- Row counts ---');

function count(table: string, extra = ''): number {
  try {
    return (db.prepare(`SELECT COUNT(*) as c FROM ${table} ${extra}`).get() as any).c;
  } catch { return -1; }
}

const booksTotal = count('books');
const booksActive = count('books', 'WHERE deleted_at IS NULL');
const booksDeleted = booksTotal - booksActive;

const rows: [string, string][] = [
  ['books', `${booksTotal} (active: ${booksActive}, deleted: ${booksDeleted})`],
  ['enum_authors', String(count('enum_authors'))],
  ['enum_genres', String(count('enum_genres'))],
  ['enum_series', String(count('enum_series'))],
  ['enum_tags', String(count('enum_tags'))],
  ['enum_languages', String(count('enum_languages'))],
  ['enum_inpx_folders', String(count('enum_inpx_folders'))],
  ['book_authors', String(count('book_authors'))],
  ['book_genres', String(count('book_genres'))],
  ['book_tags', String(count('book_tags'))],
  ['inpx_sources', String(count('inpx_sources'))],
  ['inpx_inp_cache', String(count('inpx_inp_cache'))],
  ['books_fts', String(count('books_fts'))],
];

for (const [table, cnt] of rows) {
  console.log(`  ${table.padEnd(22)} ${cnt}`);
}

// ── Storage breakdown ──────────────────────────────────────────────────────

console.log();
console.log('--- Storage by object ---');

type DbstatRow = { name: string; total_size: number };
const storage = db.prepare(`
  SELECT name, SUM(pgsize) as total_size
  FROM dbstat
  GROUP BY name
  ORDER BY total_size DESC
`).all() as DbstatRow[];

let totalSize = 0;
for (const row of storage) {
  const mb = row.total_size / 1048576;
  totalSize += row.total_size;
  if (mb >= 0.1) {
    console.log(`  ${row.name.padEnd(40)} ${mb.toFixed(1)} MB`);
  }
}
console.log(`  ${'(total used)'.padEnd(40)} ${(totalSize / 1048576).toFixed(1)} MB`);

// ── Indexes ────────────────────────────────────────────────────────────────

console.log();
console.log('--- Indexes ---');

type IdxRow = { name: string; tbl_name: string };
const indexes = db.prepare(`
  SELECT name, tbl_name FROM sqlite_master
  WHERE type = 'index' AND name NOT LIKE 'sqlite_%'
  ORDER BY tbl_name, name
`).all() as IdxRow[];

for (const idx of indexes) {
  console.log(`  ${idx.tbl_name.padEnd(22)} ${idx.name}`);
}

// ── Autoindexes ────────────────────────────────────────────────────────────

const autoIndexes = db.prepare(`
  SELECT name, tbl_name FROM sqlite_master
  WHERE type = 'index' AND name LIKE 'sqlite_autoindex_%'
  ORDER BY tbl_name
`).all() as IdxRow[];

if (autoIndexes.length > 0) {
  console.log();
  console.log('--- Auto-indexes (UNIQUE constraints) ---');
  for (const idx of autoIndexes) {
    console.log(`  ${idx.tbl_name.padEnd(22)} ${idx.name}`);
  }
}

console.log();
db.close();
