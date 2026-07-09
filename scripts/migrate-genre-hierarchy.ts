/**
 * Migration: add parent_id, fb2_code, sort_order to enum_genres
 *            and seed the FB2 genre hierarchy.
 *
 * Safe to run on existing databases. Idempotent.
 *
 * Run: npx tsx scripts/migrate-genre-hierarchy.ts
 */

import Database from 'better-sqlite3';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { INPX_GENRE_HIERARCHY, FB2_GENRE_MAP } from '../src/services/inpx/genreMap';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const dbPath = join(__dirname, '..', 'data', 'library.db');

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = OFF');

const sqliteVersion = (db.prepare('SELECT sqlite_version() as v').get() as { v: string }).v;
console.log(`SQLite ${sqliteVersion}  |  DB: ${dbPath}\n`);

// ─── Add columns if missing ───────────────────────────────────────────────────

const cols = (db.prepare(`PRAGMA table_info(enum_genres)`).all() as { name: string }[]).map(r => r.name);

if (!cols.includes('parent_id')) {
  db.exec(`ALTER TABLE enum_genres ADD COLUMN parent_id INTEGER REFERENCES enum_genres(id)`);
  console.log('  ✓ Added parent_id');
}
if (!cols.includes('fb2_code')) {
  // SQLite does not allow ADD COLUMN with UNIQUE constraint — add plain, create unique index below
  db.exec(`ALTER TABLE enum_genres ADD COLUMN fb2_code TEXT`);
  console.log('  ✓ Added fb2_code');
}
if (!cols.includes('sort_order')) {
  db.exec(`ALTER TABLE enum_genres ADD COLUMN sort_order INTEGER DEFAULT 0`);
  console.log('  ✓ Added sort_order');
}

// ─── Ensure indexes ───────────────────────────────────────────────────────────

db.exec(`CREATE INDEX IF NOT EXISTS idx_genres_parent  ON enum_genres(parent_id) WHERE parent_id IS NOT NULL`);
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_genres_fb2code ON enum_genres(fb2_code) WHERE fb2_code IS NOT NULL`);
console.log('  ✓ Indexes ensured');

// ─── Seed hierarchy ───────────────────────────────────────────────────────────

console.log('\nSeeding genre hierarchy...');

const insertParent = db.prepare(`INSERT OR IGNORE INTO enum_genres (name, sort_order) VALUES (?, ?)`);
const getId = db.prepare(`SELECT id FROM enum_genres WHERE name = ?`);
const upsertChild = db.prepare(`
  INSERT INTO enum_genres (name, group_name, fb2_code, parent_id, sort_order)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(name) DO UPDATE SET
    group_name = COALESCE(excluded.group_name, group_name),
    fb2_code   = COALESCE(fb2_code, excluded.fb2_code),
    parent_id  = COALESCE(parent_id, excluded.parent_id),
    sort_order = CASE WHEN sort_order = 0 THEN excluded.sort_order ELSE sort_order END
`);
const upsertFb2 = db.prepare(`
  INSERT INTO enum_genres (name, fb2_code, sort_order)
  VALUES (?, ?, 0)
  ON CONFLICT(name) DO UPDATE SET fb2_code = COALESCE(fb2_code, excluded.fb2_code)
`);

// Canonical fb2 code per display name (first code encountered)
const canonicalFb2 = new Map<string, string>();
for (const [code, displayName] of Object.entries(FB2_GENRE_MAP)) {
  if (!canonicalFb2.has(displayName)) canonicalFb2.set(displayName, code);
}

let inserted = 0, updated = 0;

db.transaction(() => {
  // Step 1: insert parent group rows
  for (let i = 0; i < INPX_GENRE_HIERARCHY.length; i++) {
    const changes = insertParent.run(INPX_GENRE_HIERARCHY[i].group, i).changes;
    if (changes) inserted++;
  }

  // Step 2: child genres with parent_id + fb2_code
  for (let gi = 0; gi < INPX_GENRE_HIERARCHY.length; gi++) {
    const { group, genres } = INPX_GENRE_HIERARCHY[gi];
    const parentRow = getId.get(group) as { id: number } | undefined;
    const parentId = parentRow?.id ?? null;
    for (let ci = 0; ci < genres.length; ci++) {
      const displayName = genres[ci];
      const fb2Code = canonicalFb2.get(displayName) ?? null;
      const changes = upsertChild.run(displayName, group, fb2Code, parentId, ci + 1).changes;
      if (changes) updated++;
    }
  }

  // Step 3: register fb2 aliases (codes with no hierarchy entry, or aliases)
  for (const [code, displayName] of Object.entries(FB2_GENRE_MAP)) {
    upsertFb2.run(displayName, code);
  }
})();
console.log(`  ✓ ${inserted} parent groups inserted`);
console.log(`  ✓ ${updated} child genres inserted/updated`);

// ─── Backfill parent_id from group_name for existing genres ──────────────────

console.log('Backfilling parent_id from group_name...');
const backfilled = db.prepare(`
  UPDATE enum_genres
  SET parent_id = (
    SELECT id FROM enum_genres p
    WHERE p.name = enum_genres.group_name
      AND p.id != enum_genres.id
  )
  WHERE parent_id IS NULL AND group_name IS NOT NULL
`).run().changes;
console.log(`  ✓ ${backfilled} rows backfilled`);

db.pragma('foreign_keys = ON');
db.exec('ANALYZE');

const total = (db.prepare(`SELECT COUNT(*) as n FROM enum_genres`).get() as { n: number }).n;
const withFb2 = (db.prepare(`SELECT COUNT(*) as n FROM enum_genres WHERE fb2_code IS NOT NULL`).get() as { n: number }).n;
const withParent = (db.prepare(`SELECT COUNT(*) as n FROM enum_genres WHERE parent_id IS NOT NULL`).get() as { n: number }).n;

console.log('\n' + '='.repeat(50));
console.log('Migration complete');
console.log('='.repeat(50));
console.log(`  Total genres:        ${total}`);
console.log(`  With fb2_code:       ${withFb2}`);
console.log(`  With parent_id:      ${withParent}`);

db.close();
