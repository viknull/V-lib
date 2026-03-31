/**
 * Fix: Assign FB2 genre groups to INPX genres that have group_name = NULL.
 * Run: npx tsx scripts/fix-inpx-groups.ts
 */
import { GENRE_DISPLAY_TO_GROUP } from '../src/services/inpx/genreMap';
import Database from 'better-sqlite3';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const dbPath = join(__dirname, '..', 'data', 'library.db');

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');

const nullGroupGenres = db.prepare('SELECT id, name FROM enum_genres WHERE group_name IS NULL').all() as { id: number; name: string }[];
console.log(`Genres without group: ${nullGroupGenres.length}`);

let mapped = 0;
const unmappedNames: string[] = [];
const updateGroup = db.prepare('UPDATE enum_genres SET group_name = ? WHERE id = ?');

db.transaction(() => {
  for (const g of nullGroupGenres) {
    const group = GENRE_DISPLAY_TO_GROUP[g.name];
    if (group) {
      updateGroup.run(group, g.id);
      mapped++;
    } else {
      unmappedNames.push(g.name);
    }
  }
})();

console.log(`Mapped: ${mapped}`);
console.log(`Unmapped: ${unmappedNames.length}`);
if (unmappedNames.length > 0) {
  console.log('\nUnmapped genre names:');
  for (const n of unmappedNames) console.log(`  ${n}`);
}

const remaining = (db.prepare('SELECT COUNT(*) as c FROM enum_genres WHERE group_name IS NULL').get() as any).c;
console.log(`\nRemaining without group: ${remaining}`);

// Show group stats
console.log('\nGenre groups:');
const groups = db.prepare('SELECT group_name, COUNT(*) as cnt FROM enum_genres WHERE group_name IS NOT NULL GROUP BY group_name ORDER BY cnt DESC').all() as any[];
for (const g of groups) console.log(`  ${g.group_name}: ${g.cnt}`);

db.prepare('DELETE FROM library_filter_cache').run();
db.close();
console.log('\nDone!');
