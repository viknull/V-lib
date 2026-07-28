/**
 * Find known magazine issues in an existing catalogue.
 *
 * Default mode is read-only and prints the automatic (>=90) candidates.
 * Pass --apply only after reviewing the preview:
 *   pnpm periodicals:reclassify -- --db C:\\...\\library.db --apply
 */
import Database from 'better-sqlite3';
import { resolve } from 'path';
import { registerDbFunctions, runMigrations } from '../src/libs/migrations';
import type { ImportedBook } from '../src/services/importers/types';
import {
  detectPeriodical,
  isAutomaticPeriodical,
  PERIODICAL_AUTO_CLASSIFICATION_CONFIDENCE,
  periodicalSeriesIndex,
  periodicalSeriesName,
} from '../src/services/periodicals/periodicalDetector';
import { PeriodicalIssueStore } from '../src/services/periodicals/periodicalIssueStore';

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const dbArgument = argument('--db');
if (!dbArgument) {
  console.error('Usage: pnpm periodicals:reclassify -- --db <library.db> [--apply]');
  process.exit(1);
}
const apply = process.argv.includes('--apply');
const dbPath = resolve(dbArgument);
const db = new Database(dbPath, { readonly: !apply });

if (apply) {
  registerDbFunctions(db);
  runMigrations(db);
}

const rows = db.prepare(`
  SELECT b.id, b.title, l.slug AS library_slug, bf.file_path AS file_path
  FROM books b
  LEFT JOIN libraries l ON l.id = b.library_id
  LEFT JOIN book_files bf ON bf.book_id = b.id AND bf.is_primary = 1
  WHERE b.deleted_at IS NULL
  ORDER BY b.id
`).all() as Array<{ id: number; title: string; library_slug: string | null; file_path: string | null }>;

const candidates: Array<{
  id: number;
  title: string;
  librarySlug: string | null;
  detection: NonNullable<ReturnType<typeof detectPeriodical>>;
}> = [];
for (const row of rows) {
  const book: ImportedBook = {
    title: row.title,
    authors: [],
    format: 'pdf',
    filePath: row.file_path || '',
  };
  const detection = detectPeriodical(book);
  if (isAutomaticPeriodical(detection)) {
    candidates.push({ id: row.id, title: row.title, librarySlug: row.library_slug, detection });
  }
}

const summary = new Map<string, { count: number; examples: string[] }>();
const identities = new Map<string, number>();
const libraries = new Map<string, number>();
for (const candidate of candidates) {
  const key = `${candidate.detection.periodicalName}${candidate.detection.editionKey ? ` (${candidate.detection.editionKey})` : ''}`;
  const group = summary.get(key) || { count: 0, examples: [] };
  group.count++;
  if (group.examples.length < 3) {
    group.examples.push(`${candidate.title} → ${candidate.detection.issueKey}`);
  }
  summary.set(key, group);
  const identity = [
    candidate.detection.periodicalCode,
    candidate.detection.editionKey,
    candidate.detection.issueKey,
  ].join('\0');
  identities.set(identity, (identities.get(identity) || 0) + 1);
  const library = candidate.librarySlug || 'unassigned';
  libraries.set(library, (libraries.get(library) || 0) + 1);
}

const repeatedCards = [...identities.values()].reduce((total, count) => total + Math.max(0, count - 1), 0);
console.log(
  `[periodicals] ${apply ? 'apply' : 'preview'}: ${candidates.length.toLocaleString()} automatic candidates ` +
  `(${identities.size.toLocaleString()} unique issues, ${repeatedCards.toLocaleString()} repeated cards; threshold ${PERIODICAL_AUTO_CLASSIFICATION_CONFIDENCE}%)`,
);
console.log(`  current libraries: ${[...libraries.entries()].sort((a, b) => b[1] - a[1]).map(([slug, count]) => `${slug}:${count}`).join(', ')}`);
for (const [name, group] of [...summary.entries()].sort((a, b) => b[1].count - a[1].count)) {
  console.log(`  ${name}: ${group.count.toLocaleString()} — ${group.examples.join('; ')}`);
}

if (apply && candidates.length > 0) {
  const periodicalsLibrary = db.prepare(`SELECT id FROM libraries WHERE slug = 'periodicals'`).get() as { id: number } | undefined;
  if (!periodicalsLibrary) throw new Error('Periodicals library is missing');
  const findCategory = db.prepare(`SELECT id FROM categories WHERE library_id = ? AND slug = ? LIMIT 1`);
  const moveBook = db.prepare(`UPDATE books SET library_id = ?, updated_at = unixepoch() WHERE id = ?`);
  const upsertMembership = db.prepare(`
    INSERT INTO book_library_memberships (book_id, library_id, is_primary, added_at)
    VALUES (?, ?, 1, unixepoch())
    ON CONFLICT(book_id) DO UPDATE SET library_id = excluded.library_id, is_primary = 1
  `);
  const addCategory = db.prepare(`INSERT OR IGNORE INTO books_to_categories (book_id, category_id) VALUES (?, ?)`);
  const upsertSeries = db.prepare(`INSERT INTO enum_series (name) VALUES (?) ON CONFLICT(name) DO NOTHING`);
  const getSeries = db.prepare(`SELECT id FROM enum_series WHERE name = ?`);
  const getBookSeries = db.prepare(`SELECT position FROM book_series WHERE book_id = ? AND series_id = ?`);
  const shiftBookSeries = db.prepare(`UPDATE book_series SET position = position + 1 WHERE book_id = ?`);
  const linkSeries = db.prepare(`
    INSERT INTO book_series (book_id, series_id, series_index, position)
    VALUES (?, ?, ?, 1)
    ON CONFLICT(book_id, series_id) DO UPDATE SET
      series_index = excluded.series_index,
      position = MIN(book_series.position, excluded.position)
  `);
  const issueStore = new PeriodicalIssueStore(db);
  const previousLibraries = new Set<number>();
  const currentLibrary = db.prepare(`SELECT library_id FROM books WHERE id = ?`);

  db.transaction(() => {
    for (const candidate of candidates) {
      const current = currentLibrary.get(candidate.id) as { library_id: number | null } | undefined;
      if (current?.library_id) previousLibraries.add(current.library_id);
      moveBook.run(periodicalsLibrary.id, candidate.id);
      upsertMembership.run(candidate.id, periodicalsLibrary.id);
      const category = findCategory.get(periodicalsLibrary.id, candidate.detection.topic) as { id: number } | undefined;
      if (category) addCategory.run(candidate.id, category.id);
      issueStore.record(candidate.id, candidate.detection);
      const seriesName = periodicalSeriesName(candidate.detection);
      upsertSeries.run(seriesName);
      const series = getSeries.get(seriesName) as { id: number } | undefined;
      if (series) {
        if (!getBookSeries.get(candidate.id, series.id)) shiftBookSeries.run(candidate.id);
        linkSeries.run(candidate.id, series.id, periodicalSeriesIndex(candidate.detection));
      }
    }
    const affected = [...previousLibraries, periodicalsLibrary.id];
    if (affected.length > 0) {
      const placeholders = affected.map(() => '?').join(', ');
      db.prepare(`DELETE FROM library_filter_cache WHERE library_id IN (${placeholders})`).run(...affected);
    }
  })();
  console.log(`[periodicals] applied ${candidates.length.toLocaleString()} classifications; filter cache invalidated`);
}

db.close();
