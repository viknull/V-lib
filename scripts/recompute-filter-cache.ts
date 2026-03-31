/**
 * Recompute library_filter_cache for all libraries.
 * Run: npx tsx scripts/recompute-filter-cache.ts
 */

import Database from 'better-sqlite3';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const dbPath = join(__dirname, '..', 'data', 'library.db');
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('cache_size = -64000');
db.pragma('temp_store = MEMORY');
db.pragma('mmap_size = 268435456');

db.exec(`
  CREATE TABLE IF NOT EXISTS library_filter_cache (
    library_id       INTEGER PRIMARY KEY,
    genres_json      TEXT NOT NULL DEFAULT '[]',
    genre_groups_json TEXT,
    author_count     INTEGER NOT NULL DEFAULT 0,
    series_count     INTEGER NOT NULL DEFAULT 0,
    tag_count        INTEGER NOT NULL DEFAULT 0,
    book_count       INTEGER NOT NULL DEFAULT 0,
    computed_at      INTEGER NOT NULL DEFAULT 0
  )
`);
try { db.exec(`ALTER TABLE library_filter_cache ADD COLUMN genre_groups_json TEXT`); } catch {};

const libs = db.prepare(`SELECT id, name FROM libraries`).all() as { id: number; name: string }[];
console.log(`Recomputing filter cache for ${libs.length} libraries...`);

for (const lib of libs) {
  const t0 = Date.now();
  console.log(`  ${lib.name} (id=${lib.id})...`);

  db.exec(`DROP TABLE IF EXISTS _tmp_lib_books`);
  db.prepare(`
    CREATE TEMP TABLE _tmp_lib_books AS
    SELECT id FROM books WHERE library_id = ? AND deleted_at IS NULL
  `).run(lib.id);
  db.exec(`CREATE INDEX _tmp_lib_books_idx ON _tmp_lib_books(id)`);

  const bookCount = (db.prepare(
    `SELECT COUNT(*) as c FROM _tmp_lib_books`
  ).get() as { c: number }).c;

  const genreRows = db.prepare(`
    SELECT eg.name, eg.group_name FROM enum_genres eg
    WHERE eg.id IN (
      SELECT DISTINCT bg.genre_id FROM book_genres bg
      WHERE bg.book_id IN (SELECT id FROM _tmp_lib_books)
    ) ORDER BY eg.name
  `).all() as { name: string; group_name: string | null }[];

  const genres = genreRows.map(r => r.name);

  // Build grouped genres from DB group_name
  const groupMap = new Map<string, string[]>();
  for (const r of genreRows) {
    const group = r.group_name || 'Прочее';
    if (!groupMap.has(group)) groupMap.set(group, []);
    groupMap.get(group)!.push(r.name);
  }
  const genreGroups = Array.from(groupMap.entries())
    .map(([group, g]) => ({ group, genres: g.sort() }))
    .sort((a, b) => a.group.localeCompare(b.group));

  const authorCount = (db.prepare(`
    SELECT COUNT(DISTINCT ba.author_id) as c FROM book_authors ba
    WHERE ba.book_id IN (SELECT id FROM _tmp_lib_books)
  `).get() as { c: number }).c;

  const seriesCount = (db.prepare(`
    SELECT COUNT(DISTINCT b.series_id) as c FROM books b
    WHERE b.id IN (SELECT id FROM _tmp_lib_books) AND b.series_id IS NOT NULL
  `).get() as { c: number }).c;

  let tagCount = 0;
  try {
    tagCount = (db.prepare(`
      SELECT COUNT(DISTINCT je.value) as c FROM books b, json_each(b.tags) je
      WHERE b.id IN (SELECT id FROM _tmp_lib_books) AND b.tags IS NOT NULL
    `).get() as { c: number }).c;
  } catch { /* no tags */ }

  db.exec(`DROP TABLE IF EXISTS _tmp_lib_books`);

  db.prepare(`
    INSERT OR REPLACE INTO library_filter_cache
      (library_id, genres_json, genre_groups_json, author_count, series_count, tag_count, book_count, computed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, unixepoch())
  `).run(lib.id, JSON.stringify(genres), JSON.stringify(genreGroups), authorCount, seriesCount, tagCount, bookCount);

  console.log(`    ${bookCount.toLocaleString()} books, ${authorCount.toLocaleString()} authors, ${genres.length} genres, ${seriesCount.toLocaleString()} series — ${Date.now() - t0}ms`);
}

db.close();
console.log('Done!');
