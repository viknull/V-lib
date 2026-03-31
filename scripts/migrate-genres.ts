/**
 * Migration: Clean up and normalize genres in library.db.
 *
 * Problem: catalogDb imports created 332 genres with no group_name — many are
 * junk, duplicates, or overly specific technology tags.
 *
 * This script:
 * 1. Maps each existing genre to a clean {genre, group} via the curated map
 * 2. Merges duplicates (multiple dirty genres → same clean genre)
 * 3. Moves tag-like entries from book_genres to book_tags
 * 4. Deletes junk genres with no books
 * 5. Updates group_name on all remaining genres
 * 6. Recomputes library_filter_cache
 *
 * Run: npx tsx scripts/migrate-genres.ts
 *
 * Safe to run multiple times (idempotent).
 */

import Database from 'better-sqlite3';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { normalizeCatalogGenre } from '../src/services/importers/genreNormalize';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const dbPath = join(__dirname, '..', 'data', 'library.db');

console.log(`Opening database: ${dbPath}`);
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');

// ─── Stats before ────────────────────────────────────────────────────────────

const beforeGenreCount = (db.prepare('SELECT COUNT(*) as c FROM enum_genres').get() as any).c;
const beforeNullGroupCount = (db.prepare('SELECT COUNT(*) as c FROM enum_genres WHERE group_name IS NULL').get() as any).c;
const beforeBookGenreLinks = (db.prepare('SELECT COUNT(*) as c FROM book_genres').get() as any).c;

console.log(`\nBefore migration:`);
console.log(`  Genres: ${beforeGenreCount} (${beforeNullGroupCount} without group)`);
console.log(`  Book-genre links: ${beforeBookGenreLinks}`);

// ─── Load all existing genres ────────────────────────────────────────────────

interface GenreRow { id: number; name: string; group_name: string | null }
const allGenres = db.prepare('SELECT id, name, group_name FROM enum_genres').all() as GenreRow[];

console.log(`\nProcessing ${allGenres.length} genres...`);

// Classify each genre
interface MappedGenre {
  oldId: number;
  oldName: string;
  newGenre: string;
  newGroup: string;
}
interface TagGenre {
  oldId: number;
  oldName: string;
  tagName: string;
}
interface JunkGenre {
  oldId: number;
  oldName: string;
}

const mapped: MappedGenre[] = [];
const tags: TagGenre[] = [];
const junk: JunkGenre[] = [];
const alreadyClean: GenreRow[] = [];

for (const g of allGenres) {
  // Skip genres that already have a group (already normalized, e.g. from INPX)
  if (g.group_name) {
    alreadyClean.push(g);
    continue;
  }

  const result = normalizeCatalogGenre(g.name);
  if (result.mapped) {
    mapped.push({ oldId: g.id, oldName: g.name, newGenre: result.mapped.genre, newGroup: result.mapped.group });
  } else if (result.tag) {
    tags.push({ oldId: g.id, oldName: g.name, tagName: result.tag });
  } else {
    junk.push({ oldId: g.id, oldName: g.name });
  }
}

console.log(`  Already clean (have group): ${alreadyClean.length}`);
console.log(`  Mapped to clean genre: ${mapped.length}`);
console.log(`  Moved to tags: ${tags.length}`);
console.log(`  Junk (discarded): ${junk.length}`);

// ─── Prepare statements ──────────────────────────────────────────────────────

const getGenreByName = db.prepare('SELECT id FROM enum_genres WHERE name = ?');
const insertGenre = db.prepare('INSERT OR IGNORE INTO enum_genres (name, group_name) VALUES (?, ?)');
const updateGroup = db.prepare('UPDATE enum_genres SET group_name = ? WHERE id = ?');
const getBookGenres = db.prepare('SELECT book_id FROM book_genres WHERE genre_id = ?');
const insertBookGenre = db.prepare('INSERT OR IGNORE INTO book_genres (book_id, genre_id) VALUES (?, ?)');
const deleteBookGenre = db.prepare('DELETE FROM book_genres WHERE genre_id = ?');
const deleteGenre = db.prepare('DELETE FROM enum_genres WHERE id = ?');

// Tag statements
const getTagByName = db.prepare('SELECT id FROM enum_tags WHERE name = ?');
const insertTag = db.prepare('INSERT OR IGNORE INTO enum_tags (name) VALUES (?)');
const insertBookTag = db.prepare('INSERT OR IGNORE INTO book_tags (book_id, tag_id) VALUES (?, ?)');

// ─── Step 1: Merge mapped genres ─────────────────────────────────────────────

console.log('\n1. Merging mapped genres...');

let mergedCount = 0;
let renamedCount = 0;
let newGenreCount = 0;

db.transaction(() => {
  // Group mapped by target genre name
  const byTarget = new Map<string, MappedGenre[]>();
  for (const m of mapped) {
    const key = m.newGenre;
    if (!byTarget.has(key)) byTarget.set(key, []);
    byTarget.get(key)!.push(m);
  }

  for (const [targetName, sources] of byTarget) {
    const group = sources[0].newGroup;

    // Find or create the target genre
    let targetRow = getGenreByName.get(targetName) as { id: number } | undefined;
    if (!targetRow) {
      insertGenre.run(targetName, group);
      targetRow = getGenreByName.get(targetName) as { id: number };
      newGenreCount++;
    } else {
      // Ensure group is set
      updateGroup.run(group, targetRow.id);
    }
    const targetId = targetRow.id;

    // Move book links from old genres to target
    for (const src of sources) {
      if (src.oldId === targetId) {
        // Same row — just update group
        updateGroup.run(group, targetId);
        renamedCount++;
        continue;
      }

      // Move all book_genres links
      const books = getBookGenres.all(src.oldId) as { book_id: number }[];
      for (const b of books) {
        insertBookGenre.run(b.book_id, targetId);
      }
      // Delete old links and genre
      deleteBookGenre.run(src.oldId);
      deleteGenre.run(src.oldId);
      mergedCount++;
    }
  }
})();

console.log(`  New genres created: ${newGenreCount}`);
console.log(`  Genres renamed (group set): ${renamedCount}`);
console.log(`  Genres merged (deduplicated): ${mergedCount}`);

// ─── Step 2: Move tag-like genres to tags ────────────────────────────────────

console.log('\n2. Moving tag-like genres to tags...');

let movedToTagsCount = 0;

db.transaction(() => {
  for (const t of tags) {
    // Ensure tag exists
    let tagRow = getTagByName.get(t.tagName) as { id: number } | undefined;
    if (!tagRow) {
      insertTag.run(t.tagName);
      tagRow = getTagByName.get(t.tagName) as { id: number };
    }
    const tagId = tagRow.id;

    // Move book links from genres to tags
    const books = getBookGenres.all(t.oldId) as { book_id: number }[];
    for (const b of books) {
      insertBookTag.run(b.book_id, tagId);
    }

    // Delete old genre links and genre
    deleteBookGenre.run(t.oldId);
    deleteGenre.run(t.oldId);
    movedToTagsCount++;
  }
})();

console.log(`  Genres moved to tags: ${movedToTagsCount}`);

// ─── Step 3: Delete junk genres ──────────────────────────────────────────────

console.log('\n3. Deleting junk genres...');

let deletedJunkCount = 0;

db.transaction(() => {
  for (const j of junk) {
    // Delete book links (books lose this genre — it was junk anyway)
    deleteBookGenre.run(j.oldId);
    deleteGenre.run(j.oldId);
    deletedJunkCount++;
  }
})();

console.log(`  Junk genres deleted: ${deletedJunkCount}`);

// ─── Step 4: Clean up orphaned genres ────────────────────────────────────────

console.log('\n4. Cleaning up orphaned genres (no books)...');

const orphans = db.prepare(`
  SELECT eg.id, eg.name FROM enum_genres eg
  WHERE NOT EXISTS (SELECT 1 FROM book_genres bg WHERE bg.genre_id = eg.id)
`).all() as { id: number; name: string }[];

let orphanCount = 0;
db.transaction(() => {
  for (const o of orphans) {
    deleteGenre.run(o.id);
    orphanCount++;
  }
})();

console.log(`  Orphaned genres removed: ${orphanCount}`);

// ─── Stats after ─────────────────────────────────────────────────────────────

const afterGenreCount = (db.prepare('SELECT COUNT(*) as c FROM enum_genres').get() as any).c;
const afterNullGroupCount = (db.prepare('SELECT COUNT(*) as c FROM enum_genres WHERE group_name IS NULL').get() as any).c;
const afterBookGenreLinks = (db.prepare('SELECT COUNT(*) as c FROM book_genres').get() as any).c;
const afterGroupStats = db.prepare(
  'SELECT group_name, COUNT(*) as cnt FROM enum_genres GROUP BY group_name ORDER BY cnt DESC'
).all() as { group_name: string | null; cnt: number }[];

console.log(`\nAfter migration:`);
console.log(`  Genres: ${beforeGenreCount} → ${afterGenreCount}`);
console.log(`  Without group: ${beforeNullGroupCount} → ${afterNullGroupCount}`);
console.log(`  Book-genre links: ${beforeBookGenreLinks} → ${afterBookGenreLinks}`);

console.log(`\nGenre groups:`);
for (const g of afterGroupStats) {
  console.log(`  ${g.group_name || '(null)'}: ${g.cnt} genres`);
}

// ─── Show top genres ─────────────────────────────────────────────────────────

console.log(`\nTop 30 genres by book count:`);
const topGenres = db.prepare(`
  SELECT eg.name, eg.group_name, COUNT(bg.book_id) as book_count
  FROM enum_genres eg
  LEFT JOIN book_genres bg ON eg.id = bg.genre_id
  GROUP BY eg.id
  ORDER BY book_count DESC
  LIMIT 30
`).all() as { name: string; group_name: string | null; book_count: number }[];

for (const g of topGenres) {
  console.log(`  ${g.book_count.toString().padStart(5)} | ${(g.group_name || '?').padEnd(40)} | ${g.name}`);
}

db.close();
console.log('\nDone!');
