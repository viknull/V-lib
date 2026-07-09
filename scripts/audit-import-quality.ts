import Database from 'better-sqlite3';

const dbPath = process.argv[2] || 'data/test11/library.db';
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

console.log(`DB: ${dbPath}`);
console.log(`Books: ${total}`);
console.log(`Suspicious titles: ${pct(suspiciousTitles, total)}`);
console.log(`Descriptions: ${pct(withDescription, total)}; bad descriptions: ${pct(badDescriptions, total)}`);
console.log(`Genres: ${pct(withGenres, total)}; suspicious enum_genres: ${suspiciousGenres}`);
console.log(`Misc library: ${pct(miscBooks, total)}`);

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
