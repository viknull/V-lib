import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { filesystemWorkKeyFromVirtualPath } from '../src/services/import/filesystemWorkKey';

const dbPath = process.argv.slice(2).find(argument => argument !== '--') || 'data/library.db';
const db = new Database(dbPath, { readonly: true });

function scalar(sql: string): number {
  return (db.prepare(sql).get() as { n: number }).n;
}

function rows<T = Record<string, unknown>>(sql: string): T[] {
  return db.prepare(sql).all() as T[];
}

function pct(value: number, total: number): string {
  return total > 0 ? `${value} (${(value * 100 / total).toFixed(1)}%)` : String(value);
}

const total = scalar(`SELECT COUNT(*) n FROM books WHERE deleted_at IS NULL`);
const withDescription = scalar(`
  SELECT COUNT(*) n FROM books
  WHERE deleted_at IS NULL AND description IS NOT NULL AND trim(description) <> ''
`);
const withGenres = scalar(`
  SELECT COUNT(DISTINCT b.id) n
  FROM books b JOIN book_genres bg ON bg.book_id = b.id
  WHERE b.deleted_at IS NULL
`);
const suspiciousTitles = scalar(`
  SELECT COUNT(*) n FROM books
  WHERE deleted_at IS NULL AND (
    lower(title) LIKE '%tlgm%' OR lower(title) LIKE '%it boooks%' OR
    lower(title) LIKE '%telegram%' OR lower(title) LIKE '%t.me/%' OR
    title LIKE 'database - %' OR title LIKE '%&#%' OR
    length(trim(title)) <= 3
  )
`);
const badDescriptions = scalar(`
  SELECT COUNT(*) n FROM books
  WHERE deleted_at IS NULL AND description IS NOT NULL AND (
    lower(trim(description)) IN ('none', 'null', 'undefined', '()', 'team ddu', 'downloaded from z-lib.org', 'цифровая книга') OR
    description LIKE '%<%>%' OR description LIKE '%http://%' OR description LIKE '%https://%'
  )
`);
const suspiciousGenres = scalar(`
  SELECT COUNT(*) n FROM enum_genres
  WHERE lower(name) IN ('none', 'null', 'unknown', 'без жанра')
     OR name LIKE 'www.%'
     OR name LIKE 'ISBN%'
     OR name LIKE '%.pdf'
     OR length(name) > 60
     OR instr(name, char(10)) > 0
`);
const miscBooks = scalar(`
  SELECT COUNT(*) n
  FROM books b JOIN libraries l ON l.id = b.library_id
  WHERE b.deleted_at IS NULL AND l.slug = 'misc'
`);
const coverage = rows<{
  authors: number;
  isbn: number;
  covers: number;
  years: number;
  languages: number;
  publishers: number;
}>(`
  SELECT
    COALESCE(SUM(CASE WHEN trim(COALESCE(b.author, '')) <> ''
      OR EXISTS(SELECT 1 FROM book_authors ba WHERE ba.book_id = b.id) THEN 1 ELSE 0 END), 0) authors,
    COALESCE(SUM(CASE WHEN trim(COALESCE(b.isbn, '')) <> '' THEN 1 ELSE 0 END), 0) isbn,
    COALESCE(SUM(CASE WHEN trim(COALESCE(b.cover_path, '')) <> '' THEN 1 ELSE 0 END), 0) covers,
    COALESCE(SUM(CASE WHEN b.year IS NOT NULL THEN 1 ELSE 0 END), 0) years,
    COALESCE(SUM(CASE WHEN b.language_id IS NOT NULL THEN 1 ELSE 0 END), 0) languages,
    COALESCE(SUM(CASE WHEN b.publisher_id IS NOT NULL THEN 1 ELSE 0 END), 0) publishers
  FROM books b
  WHERE b.deleted_at IS NULL
`)[0];
const quality = rows<{
  average: number;
  zero: number;
  low: number;
  medium: number;
  good: number;
  high: number;
  invalid: number;
}>(`
  SELECT
    COALESCE(ROUND(AVG(data_quality), 1), 0) average,
    COALESCE(SUM(CASE WHEN data_quality IS NULL OR data_quality = 0 THEN 1 ELSE 0 END), 0) zero,
    COALESCE(SUM(CASE WHEN data_quality BETWEEN 1 AND 24 THEN 1 ELSE 0 END), 0) low,
    COALESCE(SUM(CASE WHEN data_quality BETWEEN 25 AND 49 THEN 1 ELSE 0 END), 0) medium,
    COALESCE(SUM(CASE WHEN data_quality BETWEEN 50 AND 74 THEN 1 ELSE 0 END), 0) good,
    COALESCE(SUM(CASE WHEN data_quality BETWEEN 75 AND 100 THEN 1 ELSE 0 END), 0) high,
    COALESCE(SUM(CASE WHEN data_quality < 0 OR data_quality > 100 THEN 1 ELSE 0 END), 0) invalid
  FROM books
  WHERE deleted_at IS NULL
`)[0];
const longTitles = scalar(`
  SELECT COUNT(*) n FROM books
  WHERE deleted_at IS NULL AND length(trim(title)) >= 95
`);
const implausibleYears = scalar(`
  SELECT COUNT(*) n FROM books
  WHERE deleted_at IS NULL AND year IS NOT NULL AND (year < 1800 OR year > 2030)
`);
const primaryFormatCoverage = rows<{
  format: string;
  books: number;
  authors: number;
  descriptions: number;
  genres: number;
  languages: number;
}>(`
  SELECT
    upper(bf.format) AS format,
    COUNT(DISTINCT b.id) AS books,
    SUM(CASE WHEN trim(COALESCE(b.author, '')) <> ''
      OR EXISTS(SELECT 1 FROM book_authors ba WHERE ba.book_id = b.id) THEN 1 ELSE 0 END) AS authors,
    SUM(CASE WHEN trim(COALESCE(b.description, '')) <> '' THEN 1 ELSE 0 END) AS descriptions,
    SUM(CASE WHEN EXISTS(SELECT 1 FROM book_genres bg WHERE bg.book_id = b.id) THEN 1 ELSE 0 END) AS genres,
    SUM(CASE WHEN b.language_id IS NOT NULL THEN 1 ELSE 0 END) AS languages
  FROM books b
  JOIN book_files bf ON bf.book_id = b.id AND bf.is_primary = 1
  WHERE b.deleted_at IS NULL
  GROUP BY upper(bf.format)
  ORDER BY books DESC, format
`);
const coverPaths = rows<{ cover_path: string }>(`
  SELECT cover_path FROM books
  WHERE deleted_at IS NULL AND trim(COALESCE(cover_path, '')) <> ''
`);
const unavailableCoverPaths = coverPaths.filter(row => !existsSync(row.cover_path)).length;

interface WorkCandidate {
  bookIds: Set<number>;
}
const filesystemWorks = new Map<string, WorkCandidate>();
let filesystemFiles = 0;
for (const row of db.prepare(`
  SELECT bf.source_id, bf.book_id, bf.file_path
  FROM book_files bf
  JOIN books b ON b.id = bf.book_id
  WHERE b.deleted_at IS NULL
`).iterate() as Iterable<{ source_id: number; book_id: number; file_path: string }>) {
  const workKey = filesystemWorkKeyFromVirtualPath(row.file_path, row.source_id);
  if (!workKey) continue;
  filesystemFiles++;
  const key = `${row.source_id}\0${workKey}`;
  const current = filesystemWorks.get(key);
  if (current) current.bookIds.add(row.book_id);
  else filesystemWorks.set(key, { bookIds: new Set([row.book_id]) });
}
const duplicateFilesystemWorks = [...filesystemWorks.values()]
  .filter(candidate => candidate.bookIds.size > 1);
const duplicateFilesystemCards = duplicateFilesystemWorks
  .reduce((sum, candidate) => sum + candidate.bookIds.size - 1, 0);

console.log(`DB: ${dbPath}`);
console.log(`Books: ${total}`);
console.log(`Suspicious titles: ${pct(suspiciousTitles, total)}`);
console.log(`Long title candidates (>=95 chars): ${pct(longTitles, total)}; implausible years: ${pct(implausibleYears, total)}`);
console.log(`Descriptions: ${pct(withDescription, total)}; bad descriptions: ${pct(badDescriptions, total)}`);
console.log(`Genres: ${pct(withGenres, total)}; suspicious enum_genres: ${suspiciousGenres}`);
console.log(`Misc library: ${pct(miscBooks, total)}`);
console.log(
  `Coverage: authors ${pct(coverage.authors, total)}; ISBN ${pct(coverage.isbn, total)}; `
  + `covers ${pct(coverage.covers, total)}; years ${pct(coverage.years, total)}; `
  + `languages ${pct(coverage.languages, total)}; publishers ${pct(coverage.publishers, total)}`,
);
if (coverPaths.length > 0) {
  console.log(`Stored covers unavailable on this machine: ${pct(unavailableCoverPaths, coverPaths.length)} (may indicate a moved cover root)`);
}
if (filesystemFiles > 0) {
  console.log(`Filesystem work candidates: ${filesystemWorks.size}; cross-card candidates: ${duplicateFilesystemWorks.length}; minimum extra cards: ${duplicateFilesystemCards}`);
}
console.log(
  `Stored quality: avg ${quality.average.toFixed(1)}; zero ${pct(quality.zero, total)}; `
  + `1-24 ${pct(quality.low, total)}; 25-49 ${pct(quality.medium, total)}; `
  + `50-74 ${pct(quality.good, total)}; 75-100 ${pct(quality.high, total)}`,
);
if (quality.invalid > 0) console.log(`Invalid stored quality values: ${quality.invalid}`);

console.log('\nPrimary-format coverage:');
for (const row of primaryFormatCoverage) {
  console.log(
    `  ${row.format.padEnd(6)} ${row.books.toString().padStart(7)} books; `
    + `authors ${pct(row.authors, row.books)}, descriptions ${pct(row.descriptions, row.books)}, `
    + `genres ${pct(row.genres, row.books)}, languages ${pct(row.languages, row.books)}`,
  );
}

console.log('\nTop suspicious genres:');
for (const row of rows<{ name: string; n: number }>(`
  SELECT eg.name, COUNT(*) n
  FROM enum_genres eg
  LEFT JOIN book_genres bg ON bg.genre_id = eg.id
  WHERE lower(eg.name) IN ('none', 'null', 'unknown', 'без жанра')
     OR eg.name LIKE 'www.%'
     OR eg.name LIKE 'ISBN%'
     OR eg.name LIKE '%.pdf'
     OR length(eg.name) > 60
     OR instr(eg.name, char(10)) > 0
  GROUP BY eg.id
  ORDER BY n DESC, eg.name
  LIMIT 20
`)) {
  console.log(`  ${row.n.toString().padStart(4)}  ${row.name}`);
}

console.log('\nSuspicious title examples:');
for (const row of rows<{ id: number; title: string }>(`
  SELECT id, title FROM books
  WHERE deleted_at IS NULL AND (
    lower(title) LIKE '%tlgm%' OR lower(title) LIKE '%it boooks%' OR
    lower(title) LIKE '%telegram%' OR lower(title) LIKE '%t.me/%' OR
    title LIKE 'database - %' OR title LIKE '%&#%' OR
    length(trim(title)) <= 3
  )
  ORDER BY id
  LIMIT 20
`)) {
  console.log(`  ${row.id.toString().padStart(6)}  ${row.title}`);
}

db.close();
