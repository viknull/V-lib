/**
 * Recompute library_filter_cache for all libraries.
 *
 * Uses the production service so the command and web application share the
 * same query, normalized tag model, and cache format.
 * Run: npx tsx scripts/recompute-filter-cache.ts
 */

import { closeDb, getDb } from '../src/libs/database';
import { bookService } from '../src/services/bookService';

const db = getDb();

try {
  const libraries = db.prepare(`SELECT id, name FROM libraries ORDER BY id`)
    .all() as { id: number; name: string }[];
  console.log(`Recomputing filter cache for ${libraries.length} libraries...`);

  bookService.recomputeFilterCache();

  const rows = db.prepare(`
    SELECT l.name, fc.book_count, fc.author_count, fc.genres_json, fc.series_count
    FROM library_filter_cache fc
    JOIN libraries l ON l.id = fc.library_id
    ORDER BY l.id
  `).all() as {
    name: string;
    book_count: number;
    author_count: number;
    genres_json: string;
    series_count: number;
  }[];

  for (const row of rows) {
    let genreCount = 0;
    try { genreCount = (JSON.parse(row.genres_json) as unknown[]).length; } catch { /* repaired on next run */ }
    console.log(`  ${row.name}: ${row.book_count.toLocaleString()} books, ${row.author_count.toLocaleString()} authors, ${genreCount} genres, ${row.series_count.toLocaleString()} series`);
  }
} finally {
  closeDb();
}
