/**
 * Match cover files to catalog.db books.
 *
 * The catalog.db `cover` field contains intended cover filenames but with
 * original casing, punctuation, and sometimes truncation. The actual cover
 * files in the covers directory are slugified. This script bridges the gap.
 *
 * Matching pipeline per book (priority order):
 *   1. exact         — case-insensitive exact match
 *   2. key_cover     — normalize both, compare (strips all punctuation/spaces)
 *   3. fwd_cover     — cover key is a prefix of the file key (cover is shorter)
 *   4. rev_cover     — file key is a prefix of cover key (file is shorter/truncated)
 *   5. key_filename  — normalize file_name stem
 *   6. fwd_filename  — file_name key is a prefix of cover file key
 *   7. rev_filename  — cover file key is a prefix of file_name key
 *   8. key_title     — normalize book title
 *   9. fwd_title     — title key is a prefix of cover file key
 *  10. rev_title     — cover file key is a prefix of title key
 *
 * Usage:
 *   npx tsx scripts/match-catalog-covers.ts [options]
 *
 *   --db      <path>   path to catalog.db (default: data/catalog_inspect.db)
 *   --covers  <path>   path to covers.txt (default: covers.txt in project root)
 *   --update           write matched filename back to catalog.db cover field
 *   --output  <path>   write TSV report to file instead of stdout
 *   --min-key <n>      minimum key length for prefix match (default: 8)
 */

import Database from 'better-sqlite3';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { basename, extname } from 'path';

// ─── Args ─────────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const getArg = (flag: string) => { const i = args.indexOf(flag); return i !== -1 ? args[i + 1] : null; };

const DB_PATH     = getArg('--db')      ?? 'c:/src/v/book-lib/data/catalog_inspect.db';
const COVERS_FILE = getArg('--covers')  ?? 'c:/src/v/book-lib/covers.txt';
const OUTPUT_FILE = getArg('--output')  ?? null;
const DO_UPDATE   = args.includes('--update');
const MIN_KEY     = parseInt(getArg('--min-key') ?? '8', 10);

if (!existsSync(DB_PATH))     { console.error('DB not found:', DB_PATH); process.exit(1); }
if (!existsSync(COVERS_FILE)) { console.error('covers.txt not found:', COVERS_FILE); process.exit(1); }

// ─── Load cover files ─────────────────────────────────────────────────────────

const coverFiles = readFileSync(COVERS_FILE, 'utf8')
  .split('\n')
  .map(l => l.trim())
  .filter(l => l.length > 0 && /\.(jpg|jpeg|png|webp)$/i.test(l));

console.error(`Loaded ${coverFiles.length} cover files`);

// ─── Normalization ────────────────────────────────────────────────────────────

/**
 * Strip image extension from filename. Handles:
 *   - normal:    "foo.jpg"     → "foo"
 *   - truncated: "foo.jp"      → "foo"
 *   - no ext:    "foo-bar"     → "foo-bar"
 */
function stem(s: string): string {
  return s
    .replace(/\.webp$/i, '')
    .replace(/\.jpe?g$/i, '')
    .replace(/\.png$/i, '')
    .replace(/\.jp[ex]?$/i, '');   // truncated .jpeg → .jpe or .jp
}

/**
 * Normalize a string to a compact comparison key:
 *   - lowercase
 *   - keep only Cyrillic letters, Latin letters, digits
 *   - strip everything else (spaces, hyphens, underscores, punctuation, brackets)
 *
 * Example:
 *   "mongodb-в-действии"              → "mongodbвдействии"
 *   "MongoDB в действии. 2-е изд."   → "mongodbвдействии2еизд"
 */
function key(s: string): string {
  return s.toLowerCase().replace(/[^a-zа-яёa-z0-9]/gu, '');
}

// ─── Index cover files ────────────────────────────────────────────────────────
//
// exactMap:  lowercase(filename)  → filename   (for case-insensitive exact match)
// keyMap:    key(stem)           → filename   (for normalized key match)
// sortedKeys: [key, filename][]  sorted by key  (for binary-search prefix matches)

const exactMap = new Map<string, string>();
const keyMap   = new Map<string, string>();

for (const f of coverFiles) {
  exactMap.set(f.toLowerCase(), f);
  const k = key(stem(f));
  if (k.length >= MIN_KEY && !keyMap.has(k)) keyMap.set(k, f);
}

// Sorted array for binary-search prefix matching
const sortedKeys: [string, string][] = [...keyMap.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1);

console.error(`Index: ${keyMap.size} unique keys (min ${MIN_KEY} chars)`);

// ─── Matching functions ───────────────────────────────────────────────────────

/** Binary search: find index of first entry whose key >= target */
function lowerBound(target: string): number {
  let lo = 0, hi = sortedKeys.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sortedKeys[mid][0] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Forward prefix: the query key is a prefix of the cover file key.
 * e.g. query="mongodbвдействии" matches "mongodbвдействиианторкайлбэнкер"
 */
function matchFwdPrefix(queryKey: string): { file: string; method: string; ambiguous: boolean } | null {
  if (queryKey.length < MIN_KEY) return null;

  const lo = lowerBound(queryKey);
  const candidates: string[] = [];
  for (let i = lo; i < sortedKeys.length; i++) {
    if (!sortedKeys[i][0].startsWith(queryKey)) break;
    candidates.push(sortedKeys[i][1]);
  }
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return { file: candidates[0], method: 'fwd', ambiguous: false };
  return { file: candidates[0], method: 'fwd', ambiguous: true };  // return first; flag as ambiguous
}

/**
 * Reverse prefix: the cover file key is a prefix of the query key.
 * e.g. query="mysqlпомаксимумупроверенныестратегии" matches "mysqlпомаксимуму"
 */
function matchRevPrefix(queryKey: string): { file: string; method: string; ambiguous: boolean } | null {
  if (queryKey.length < MIN_KEY) return null;

  // Find all cover keys that are strict prefixes of queryKey
  // A cover key ck is a prefix of queryKey iff queryKey.startsWith(ck)
  // Efficient: binary search to find keys in range [queryKey[0..MIN_KEY], queryKey]
  const candidates: [string, string][] = [];

  // Scan from MIN_KEY upward to queryKey.length
  for (let len = MIN_KEY; len <= queryKey.length - 1; len++) {
    const prefix = queryKey.slice(0, len);
    const entry = keyMap.get(prefix);
    if (entry) candidates.push([prefix, entry]);
  }

  if (candidates.length === 0) return null;
  // Pick the longest matching prefix (most specific)
  candidates.sort((a, b) => b[0].length - a[0].length);
  return {
    file: candidates[0][1],
    method: 'rev',
    ambiguous: candidates.length > 1,
  };
}

interface MatchResult {
  file: string;
  method: string;
  ambiguous?: boolean;
}

function tryMatch(queryStr: string, source: string): MatchResult | null {
  if (!queryStr) return null;

  const k = key(stem(queryStr));
  if (!k || k.length < MIN_KEY) return null;

  // Exact key match
  const exact = keyMap.get(k);
  if (exact) return { file: exact, method: `key_${source}` };

  // Forward prefix: query is prefix of cover key
  const fwd = matchFwdPrefix(k);
  if (fwd) return { ...fwd, method: `fwd_${source}${fwd.ambiguous ? '_multi' : ''}` };

  // Reverse prefix: cover key is prefix of query
  const rev = matchRevPrefix(k);
  if (rev) return { ...rev, method: `rev_${source}${rev.ambiguous ? '_multi' : ''}` };

  return null;
}

// ─── Main loop ────────────────────────────────────────────────────────────────

const db = new Database(DB_PATH, DO_UPDATE ? undefined : { readonly: true });
db.pragma('journal_mode = WAL');

const books = db.prepare(`
  SELECT id, title, file_name, cover
  FROM books
  WHERE duplicate_of IS NULL
  ORDER BY id
`).all() as { id: number; title: string | null; file_name: string | null; cover: string | null }[];

console.error(`Processing ${books.length} books...`);

interface BookResult {
  bookId: number;
  title: string;
  coverField: string;
  matchedFile: string;
  method: string;
}

const matched: BookResult[] = [];
const unmatched: { bookId: number; title: string; coverField: string }[] = [];
const methodCounts: Record<string, number> = {};

for (const book of books) {
  const title      = book.title ?? '';
  const coverField = book.cover ?? '';
  const fileName   = book.file_name ? stem(basename(book.file_name, extname(book.file_name))) : '';

  let result: MatchResult | null = null;

  // Step 1: case-insensitive exact match
  if (!result && coverField) {
    const found = exactMap.get(coverField.toLowerCase());
    if (found) result = { file: found, method: 'exact' };
  }

  // Steps 2-4: cover field (key_cover, fwd_cover, rev_cover)
  if (!result && coverField) result = tryMatch(coverField, 'cover');

  // Steps 5-7: file_name stem
  if (!result && fileName) result = tryMatch(fileName, 'filename');

  // Steps 8-10: book title
  if (!result && title) result = tryMatch(title, 'title');

  if (result) {
    matched.push({ bookId: book.id, title, coverField, matchedFile: result.file, method: result.method });
    methodCounts[result.method] = (methodCounts[result.method] ?? 0) + 1;
  } else {
    unmatched.push({ bookId: book.id, title, coverField });
  }
}

// ─── Update DB ────────────────────────────────────────────────────────────────

if (DO_UPDATE) {
  const stmt = db.prepare('UPDATE books SET cover = ? WHERE id = ?');
  db.transaction(() => { for (const m of matched) stmt.run(m.matchedFile, m.bookId); })();
  console.error(`Updated ${matched.length} rows`);
}

db.close();

// ─── Report ───────────────────────────────────────────────────────────────────

const lines = [
  '# MATCHED',
  '# book_id\ttitle\tcover_field\tmatched_file\tmethod',
  ...matched.map(m => `${m.bookId}\t${m.title}\t${m.coverField}\t${m.matchedFile}\t${m.method}`),
  '',
  '# UNMATCHED',
  '# book_id\ttitle\tcover_field',
  ...unmatched.map(u => `${u.bookId}\t${u.title}\t${u.coverField}`),
];

if (OUTPUT_FILE) {
  writeFileSync(OUTPUT_FILE, lines.join('\n'), 'utf8');
  console.error(`Report written to ${OUTPUT_FILE}`);
} else {
  process.stdout.write(lines.join('\n') + '\n');
}

// ─── Summary ─────────────────────────────────────────────────────────────────

const total = books.length;
console.error('\n=== SUMMARY ===');
console.error(`Total:     ${total}`);
console.error(`Matched:   ${matched.length}  (${(matched.length / total * 100).toFixed(1)}%)`);
console.error(`Unmatched: ${unmatched.length}  (${(unmatched.length / total * 100).toFixed(1)}%)`);
console.error('\nBy method:');
for (const [m, c] of Object.entries(methodCounts).sort((a, b) => b[1] - a[1])) {
  console.error(`  ${m.padEnd(24)} ${c}`);
}
if (!DO_UPDATE) console.error('\nDry run — add --update to write to catalog.db');
