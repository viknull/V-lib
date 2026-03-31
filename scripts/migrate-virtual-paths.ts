/**
 * Migrate real filesystem paths in book_files to virtual paths.
 *
 * Converts absolute paths to virtual scheme://sourceId/filename format
 * (filename only, no directory structure) for all non-INPX sources:
 *
 *   filesystem  → fs://sourceId/file.fb2
 *   flib        → flib://sourceId/12345.fb2
 *   libgen      → libgen://sourceId/abc123.pdf
 *   catalog_db  → catalog_db://sourceId/file.pdf
 *
 * Run: npx tsx scripts/migrate-virtual-paths.ts
 */

import Database from 'better-sqlite3';
import { dirname, join, basename } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dbPath = join(__dirname, '..', 'data', 'library.db');
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');

const SCHEME: Record<string, string> = {
  filesystem: 'fs',
  flib:       'flib',
  libgen:     'libgen',
  catalog_db: 'catalog_db',
};

// Load non-INPX sources
const sources = db.prepare(
  "SELECT id, type FROM sources WHERE type != 'inpx'"
).all() as { id: number; type: string }[];

if (sources.length === 0) {
  console.log('No non-INPX sources found.');
  db.close();
  process.exit(0);
}

console.log(`Found ${sources.length} source(s) to process:`);
for (const s of sources) {
  console.log(`  id=${s.id} type=${s.type} → scheme="${SCHEME[s.type] ?? s.type}"`);
}

const getCount = db.prepare(
  'SELECT COUNT(*) as cnt FROM book_files WHERE source_id = ?'
);
const getRows = db.prepare(
  'SELECT id, file_path FROM book_files WHERE source_id = ?'
);
const updatePath = db.prepare(
  'UPDATE book_files SET file_path = ? WHERE id = ?'
);

let totalUpdated = 0;
let totalSkipped = 0;

for (const source of sources) {
  const scheme = SCHEME[source.type] ?? source.type;
  const prefix = `${scheme}://${source.id}/`;

  const { cnt } = getCount.get(source.id) as { cnt: number };
  console.log(`\n[${source.type} id=${source.id}] ${cnt.toLocaleString()} rows`);

  let updated = 0;
  let skipped = 0;

  const migrate = db.transaction(() => {
    const rows = getRows.all(source.id) as { id: number; file_path: string }[];
    for (const row of rows) {
      // Skip already-virtual paths
      if (row.file_path.includes('://')) {
        skipped++;
        continue;
      }

      const filename = basename(row.file_path);
      if (!filename) {
        skipped++;
        continue;
      }

      const virtualPath = prefix + filename;
      updatePath.run(virtualPath, row.id);
      updated++;
    }
  });

  migrate();

  console.log(`  updated: ${updated.toLocaleString()}, skipped: ${skipped.toLocaleString()}`);
  totalUpdated += updated;
  totalSkipped += skipped;
}

console.log(`\nDone. Total updated: ${totalUpdated.toLocaleString()}, skipped: ${totalSkipped.toLocaleString()}`);
db.close();
