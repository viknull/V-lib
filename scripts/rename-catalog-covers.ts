/**
 * Rename cover files to match the book filename (same stem, .jpg extension).
 *
 * Reads catalog.db for each book's file_name, checks if {catalog_id}.jpg
 * exists in the covers directory, and renames it to {file_name_stem}.jpg.
 *
 * Example:
 *   book id=4, file_name="mongodb_v_deystvii.pdf"
 *   4.jpg  →  mongodb_v_deystvii.jpg
 *
 * Edge cases handled:
 *   - Target name already exists as an unmatched slug file → skip rename,
 *     point catalog.db to the existing file (it's likely the correct cover)
 *   - Two books map to same file_name stem → second gets _{id} suffix
 *   - Books with no file_name keep their {id}.jpg name
 *
 * Also updates catalog.db cover field to the new filename.
 *
 * Usage:
 *   npx tsx scripts/rename-catalog-covers.ts \
 *     --db      <catalog.db path>   (required)
 *     --covers  <covers directory>  (required)
 *     --execute                     (default: dry-run)
 */

import { renameSync, unlinkSync, existsSync, readdirSync } from 'fs';
import { join, basename, extname } from 'path';
import Database from 'better-sqlite3';

/**
 * Build a URL-friendly slug from a book title.
 * Keeps Cyrillic, Latin letters and digits; collapses the rest into hyphens.
 * Strips common format tags like [DJVU], [PDF], (fb2) etc.
 */
function titleSlug(title: string): string {
  return title
    .replace(/\[.*?\]/g, '')          // remove [DJVU], [PDF], [2023] etc.
    .replace(/\((?:pdf|djvu|fb2|epub|mobi)\)/gi, '')
    .toLowerCase()
    .replace(/[^a-zа-яё0-9]+/gu, '-') // anything not letter/digit → hyphen
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);                     // limit length
}

// ─── Args ─────────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const getArg = (flag: string) => { const i = args.indexOf(flag); return i !== -1 ? args[i + 1] : null; };

const DB_PATH    = getArg('--db');
const COVERS_DIR = getArg('--covers');
const EXECUTE    = args.includes('--execute');

if (!DB_PATH || !COVERS_DIR) {
  console.error('Usage: rename-catalog-covers.ts --db <catalog.db> --covers <dir> [--execute]');
  process.exit(1);
}
if (!existsSync(DB_PATH))    { console.error('DB not found:', DB_PATH); process.exit(1); }
if (!existsSync(COVERS_DIR)) { console.error('Covers dir not found:', COVERS_DIR); process.exit(1); }

// ─── Load covers directory ────────────────────────────────────────────────────

const dirFiles = new Set(readdirSync(COVERS_DIR));
console.log(`Covers dir: ${dirFiles.size} files`);

// ─── Load books from catalog.db ───────────────────────────────────────────────

const db = new Database(DB_PATH, EXECUTE ? undefined : { readonly: true });
db.pragma('journal_mode = WAL');

const books = db.prepare(
  `SELECT id, title, file_name FROM books WHERE duplicate_of IS NULL ORDER BY id`
).all() as { id: number; title: string | null; file_name: string | null }[];

console.log(`Books in catalog.db: ${books.length}`);

// ─── Build rename plan ────────────────────────────────────────────────────────

interface RenameOp {
  fromName: string;   // current filename ({id}.jpg)
  toName: string;     // target filename
  bookId: number;
  note: string;       // why this toName was chosen
}

interface DbUpdate {
  bookId: number;
  coverName: string;  // what to set in catalog.db cover field
}

// Track which target names are claimed by this pass (to detect op-vs-op collisions)
const claimedTargets = new Map<string, number>(); // toName → bookId

const ops: RenameOp[] = [];
const dbUpdates: DbUpdate[] = [];
let nocover = 0;
let noFilename = 0;
let alreadyCorrect = 0;
let usesExistingSlug = 0;

for (const book of books) {
  const fromName = `${book.id}.jpg`;

  // Only process books that have a {id}.jpg cover file
  if (!dirFiles.has(fromName)) {
    nocover++;
    continue;
  }

  // Determine target stem: prefer file_name, fall back to title slug
  let fileStem: string;
  if (book.file_name?.trim()) {
    fileStem = basename(book.file_name.trim(), extname(book.file_name.trim()));
  } else if (book.title?.trim()) {
    fileStem = titleSlug(book.title.trim());
    noFilename++;
  } else {
    // No file_name and no title — keep {id}.jpg
    noFilename++;
    dbUpdates.push({ bookId: book.id, coverName: fromName });
    continue;
  }
  let toName = `${fileStem}.jpg`;

  // Case 1: already correctly named
  if (toName === fromName) {
    alreadyCorrect++;
    dbUpdates.push({ bookId: book.id, coverName: toName });
    continue;
  }

  // Case 2: target is an existing slug file (unmatched cover that already has the right name)
  // → skip the rename, point catalog.db to the existing file instead
  if (dirFiles.has(toName) && !toName.match(/^\d+\.jpg$/)) {
    usesExistingSlug++;
    dbUpdates.push({ bookId: book.id, coverName: toName });
    // Mark the source {id}.jpg for deletion (redundant — the slug file is the right one)
    ops.push({ fromName, toName: `__delete__${fromName}`, bookId: book.id, note: `slug "${toName}" exists` });
    continue;
  }

  // Case 3: op-vs-op collision (two books want same file_name stem)
  if (claimedTargets.has(toName)) {
    toName = `${fileStem}_${book.id}.jpg`;
  }

  claimedTargets.set(toName, book.id);
  ops.push({ fromName, toName, bookId: book.id, note: '' });
  dbUpdates.push({ bookId: book.id, coverName: toName });
}

// ─── Stats ────────────────────────────────────────────────────────────────────

const renames    = ops.filter(o => !o.toName.startsWith('__delete__'));
const deletes    = ops.filter(o => o.toName.startsWith('__delete__'));
const withSuffix = renames.filter(o => o.toName.includes(`_${o.bookId}.jpg`));

console.log(`\n=== PLAN ===`);
console.log(`Will rename:                  ${renames.length}`);
console.log(`Will delete (slug exists):    ${deletes.length}`);
console.log(`No cover file (skipped):      ${nocover}`);
console.log(`No file_name (keep id.jpg):   ${noFilename}`);
console.log(`Already correctly named:      ${alreadyCorrect}`);
console.log(`Uses existing slug cover:     ${usesExistingSlug}`);
console.log(`Collision suffix added:       ${withSuffix.length}`);
console.log(`catalog.db rows to update:    ${dbUpdates.length}`);

console.log('\nSample renames (first 15):');
for (const op of renames.slice(0, 15)) {
  const note = op.note ? ` [${op.note}]` : withSuffix.includes(op) ? ' [collision]' : '';
  console.log(`  ${op.fromName.padEnd(12)}  →  ${op.toName}${note}`);
}
if (renames.length > 15) console.log(`  ... and ${renames.length - 15} more`);

if (deletes.length > 0) {
  console.log('\nSample deletes (numeric file redundant, slug exists):');
  for (const op of deletes.slice(0, 5)) {
    console.log(`  delete ${op.fromName.padEnd(12)}  — ${op.note}`);
  }
}

if (!EXECUTE) {
  console.log('\nDry run — add --execute to apply changes');
  db.close();
  process.exit(0);
}

// ─── Execute: rename / delete files ──────────────────────────────────────────

console.log('\nProcessing files...');
let renamed = 0, deleted = 0, failed = 0;

for (const op of renames) {
  const from = join(COVERS_DIR, op.fromName);
  const to   = join(COVERS_DIR, op.toName);
  try {
    // On Windows, rename fails if target exists — remove first
    if (dirFiles.has(op.toName)) unlinkSync(to);
    renameSync(from, to);
    renamed++;
  } catch (err: any) {
    console.error(`  FAILED: ${op.fromName} → ${op.toName}: ${err.message}`);
    failed++;
  }
  if ((renamed + failed) % 500 === 0) process.stdout.write(`\r  ${renamed + failed}/${renames.length}...`);
}
process.stdout.write('\n');

for (const op of deletes) {
  const toDelete = op.toName.replace('__delete__', '');
  try {
    unlinkSync(join(COVERS_DIR, toDelete));
    deleted++;
  } catch (err: any) {
    console.error(`  DELETE FAILED: ${toDelete}: ${err.message}`);
  }
}

// ─── Execute: update catalog.db ──────────────────────────────────────────────

console.log('Updating catalog.db cover field...');
const stmt = db.prepare('UPDATE books SET cover = ? WHERE id = ?');
db.transaction(() => {
  for (const u of dbUpdates) stmt.run(u.coverName, u.bookId);
})();
db.close();

// ─── Summary ─────────────────────────────────────────────────────────────────

console.log(`\n=== DONE ===`);
console.log(`Renamed:         ${renamed}`);
if (deleted) console.log(`Deleted:         ${deleted}`);
if (failed)  console.log(`Failed:          ${failed}`);
console.log(`DB rows updated: ${dbUpdates.length}`);
