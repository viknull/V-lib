/**
 * Migration: Merge keywords + tags into unified "tags" junction table.
 *
 * Steps:
 * 1. Rename enum_keywords → enum_tags
 * 2. Rename book_keywords → book_tags  (with column keyword_id → tag_id)
 * 3. Migrate books.tags JSON array into book_tags junction table
 * 4. Drop books.tags column
 * 5. Recreate indexes
 *
 * Run: npx tsx scripts/migrate-keywords-to-tags.ts
 */

import Database from 'better-sqlite3';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const dbPath = join(__dirname, '..', 'data', 'library.db');

console.log(`Opening database: ${dbPath}`);
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = OFF'); // Need this for ALTER TABLE operations

// ─── Step 1: Rename enum_keywords → enum_tags ──────────────────────────────

console.log('\n1. Renaming enum_keywords → enum_tags...');
try {
  db.exec(`ALTER TABLE enum_keywords RENAME TO enum_tags`);
  console.log('   Done.');
} catch (e: any) {
  if (e.message.includes('already exists')) {
    console.log('   enum_tags already exists, skipping rename.');
  } else {
    throw e;
  }
}

// ─── Step 2: Create new book_tags from book_keywords ────────────────────────

console.log('2. Creating book_tags from book_keywords...');
try {
  db.exec(`
    CREATE TABLE book_tags (
      book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      tag_id  INTEGER NOT NULL REFERENCES enum_tags(id),
      PRIMARY KEY (book_id, tag_id)
    )
  `);
  // Copy data
  db.exec(`
    INSERT OR IGNORE INTO book_tags (book_id, tag_id)
    SELECT book_id, keyword_id FROM book_keywords
  `);
  const count = (db.prepare(`SELECT COUNT(*) as c FROM book_tags`).get() as { c: number }).c;
  console.log(`   Copied ${count} rows to book_tags.`);
} catch (e: any) {
  if (e.message.includes('already exists')) {
    console.log('   book_tags already exists, skipping.');
  } else {
    throw e;
  }
}

// ─── Step 3: Migrate books.tags JSON → book_tags junction ───────────────────

console.log('3. Migrating books.tags JSON → book_tags junction...');

const insertTag = db.prepare(`INSERT OR IGNORE INTO enum_tags (name) VALUES (?)`);
const getTagId = db.prepare(`SELECT id FROM enum_tags WHERE name = ?`);
const insertBookTag = db.prepare(`INSERT OR IGNORE INTO book_tags (book_id, tag_id) VALUES (?, ?)`);

const booksWithTags = db.prepare(`
  SELECT id, tags FROM books WHERE tags IS NOT NULL AND tags != '[]' AND tags != ''
`).all() as { id: number; tags: string }[];

console.log(`   Found ${booksWithTags.length} books with JSON tags.`);

let migratedCount = 0;
db.transaction(() => {
  for (const row of booksWithTags) {
    try {
      const tags: string[] = JSON.parse(row.tags);
      for (const tag of tags) {
        if (!tag || typeof tag !== 'string') continue;
        const trimmed = tag.trim();
        if (!trimmed) continue;
        insertTag.run(trimmed);
        const tagId = (getTagId.get(trimmed) as { id: number }).id;
        insertBookTag.run(row.id, tagId);
        migratedCount++;
      }
    } catch {
      // Skip invalid JSON
    }
  }
})();

console.log(`   Migrated ${migratedCount} tag links from JSON.`);

// ─── Step 4: Create index on book_tags ──────────────────────────────────────

console.log('4. Creating indexes...');
db.exec(`CREATE INDEX IF NOT EXISTS idx_book_tags_tag ON book_tags(tag_id)`);
console.log('   Done.');

// ─── Step 5: Drop old table and column ──────────────────────────────────────

console.log('5. Dropping old book_keywords table...');
try {
  db.exec(`DROP TABLE IF EXISTS book_keywords`);
  console.log('   Dropped book_keywords.');
} catch (e: any) {
  console.log(`   Warning: ${e.message}`);
}

// Drop books.tags JSON column by recreating the table
console.log('6. Removing books.tags JSON column...');
try {
  // Check if column exists
  const cols = db.prepare(`PRAGMA table_info(books)`).all() as { name: string }[];
  if (cols.some(c => c.name === 'tags')) {
    db.exec(`ALTER TABLE books DROP COLUMN tags`);
    console.log('   Dropped books.tags column.');
  } else {
    console.log('   books.tags column already removed.');
  }
} catch (e: any) {
  console.log(`   Warning: Could not drop column (SQLite <3.35): ${e.message}`);
  console.log('   The column will remain but be unused.');
}

// ─── Step 6: Drop old index ─────────────────────────────────────────────────

console.log('7. Cleaning up old indexes...');
db.exec(`DROP INDEX IF EXISTS idx_book_keywords_keyword`);

// ─── Stats ──────────────────────────────────────────────────────────────────

const tagCount = (db.prepare(`SELECT COUNT(*) as c FROM enum_tags`).get() as { c: number }).c;
const linkCount = (db.prepare(`SELECT COUNT(*) as c FROM book_tags`).get() as { c: number }).c;

console.log('\n' + '='.repeat(50));
console.log('Migration complete!');
console.log(`  enum_tags:  ${tagCount} unique tags`);
console.log(`  book_tags:  ${linkCount} book-tag links`);
console.log('='.repeat(50));

db.pragma('foreign_keys = ON');
db.close();
