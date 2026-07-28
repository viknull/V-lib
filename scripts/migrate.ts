import Database from 'better-sqlite3';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { mkdirSync, existsSync, readFileSync } from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');

const dataDir = join(rootDir, 'data');
if (!existsSync(dataDir)) {
  mkdirSync(dataDir, { recursive: true });
}
mkdirSync(join(dataDir, 'covers'), { recursive: true });
mkdirSync(join(dataDir, 'libraries'), { recursive: true });

const dbPath = join(dataDir, 'library.db');
const db = new Database(dbPath);

const sqliteVersion = (db.prepare('SELECT sqlite_version() as v').get() as { v: string }).v;
console.log(`SQLite version: ${sqliteVersion} (better-sqlite3)`);

db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('cache_size = -64000');
db.pragma('temp_store = MEMORY');
db.pragma('foreign_keys = ON');

console.log('Running migrations...');

// ─── users ───────────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at    DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// ─── books (canonical definition — user_id nullable as uploaded_by) ──────────
//
// NOTE: If the table already exists with user_id NOT NULL (old schema),
// we recreate it in the migration block below. The CREATE TABLE IF NOT EXISTS
// here is only reached on a fresh database.

db.exec(`
  CREATE TABLE IF NOT EXISTS books (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    hash             TEXT UNIQUE NOT NULL,
    user_id          INTEGER,
    library_id       INTEGER DEFAULT 1,
    format           TEXT NOT NULL,
    title            TEXT NOT NULL,
    author           TEXT,
    series           TEXT,
    series_index     INTEGER,
    language         TEXT,
    publisher        TEXT,
    published_date   TEXT,
    description      TEXT,
    subjects         TEXT,
    genres           TEXT,
    tags             TEXT,
    date_written     TEXT,
    date_added       INTEGER,
    cover_path       TEXT,
    file_path        TEXT NOT NULL,
    file_size        INTEGER,
    page_count       INTEGER,
    rating           INTEGER DEFAULT 0,
    is_exclusive     BOOLEAN DEFAULT FALSE,
    age_restriction  INTEGER DEFAULT 0,
    views            INTEGER DEFAULT 0,
    likes            INTEGER DEFAULT 0,
    created_at       DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at       DATETIME DEFAULT CURRENT_TIMESTAMP,
    deleted_at       DATETIME,
    original_filename TEXT,
    file_mtime       INTEGER,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (library_id) REFERENCES libraries(id)
  )
`);

// ─── Migration: make user_id nullable + add new columns ──────────────────────
// Check by looking for original_filename column. If absent — old schema detected.
{
  const tableInfo = db.prepare(`PRAGMA table_info(books)`).all() as any[];
  const hasOriginalFilename = tableInfo.some((col) => col.name === 'original_filename');

  if (!hasOriginalFilename) {
    console.log('Migrating books table (user_id → nullable, adding new columns)...');
    const hasLibraryId = tableInfo.some((col) => col.name === 'library_id');

    db.pragma('foreign_keys = OFF');
    db.transaction(() => {
      db.exec(`
        CREATE TABLE books_v2 (
          id               INTEGER PRIMARY KEY AUTOINCREMENT,
          hash             TEXT UNIQUE NOT NULL,
          user_id          INTEGER,
          library_id       INTEGER DEFAULT 1,
          format           TEXT NOT NULL,
          title            TEXT NOT NULL,
          author           TEXT,
          series           TEXT,
          series_index     INTEGER,
          language         TEXT,
          publisher        TEXT,
          published_date   TEXT,
          description      TEXT,
          subjects         TEXT,
          genres           TEXT,
          tags             TEXT,
          date_written     TEXT,
          date_added       INTEGER,
          cover_path       TEXT,
          file_path        TEXT NOT NULL,
          file_size        INTEGER,
          page_count       INTEGER,
          rating           INTEGER DEFAULT 0,
          is_exclusive     BOOLEAN DEFAULT FALSE,
          age_restriction  INTEGER DEFAULT 0,
          views            INTEGER DEFAULT 0,
          likes            INTEGER DEFAULT 0,
          created_at       DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at       DATETIME DEFAULT CURRENT_TIMESTAMP,
          deleted_at       DATETIME,
          original_filename TEXT,
          file_mtime       INTEGER,
          FOREIGN KEY (user_id) REFERENCES users(id)
        )
      `);

      const libIdExpr = hasLibraryId ? 'COALESCE(library_id, 1)' : '1';
      db.exec(`
        INSERT INTO books_v2 (
          id, hash, user_id, library_id, format, title, author, series, series_index,
          language, publisher, published_date, description, subjects, genres, tags,
          date_written, date_added, cover_path, file_path, file_size, page_count,
          rating, is_exclusive, age_restriction, views, likes,
          created_at, updated_at, deleted_at, original_filename, file_mtime
        )
        SELECT
          id, hash, user_id, ${libIdExpr}, format, title, author, series, series_index,
          language, publisher, published_date, description, subjects, genres, tags,
          date_written, date_added, cover_path, file_path, file_size, page_count,
          rating, is_exclusive, age_restriction, views, likes,
          created_at, updated_at, deleted_at, NULL, NULL
        FROM books
      `);

      db.exec(`DROP TABLE books`);
      db.exec(`ALTER TABLE books_v2 RENAME TO books`);
    })();
    db.pragma('foreign_keys = ON');

    console.log('✅ Books table migrated');
  }
}

// ─── book_sections ───────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS book_sections (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id       INTEGER NOT NULL,
    section_index INTEGER NOT NULL,
    title         TEXT NOT NULL,
    href          TEXT NOT NULL,
    cfi           TEXT,
    size          INTEGER,
    is_linear     BOOLEAN DEFAULT TRUE,
    level         INTEGER DEFAULT 0,
    content_hash  TEXT,
    created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (book_id) REFERENCES books(id),
    UNIQUE(book_id, section_index)
  )
`);

try { db.exec(`ALTER TABLE book_sections ADD COLUMN level INTEGER DEFAULT 0`); } catch {}
db.exec(`CREATE INDEX IF NOT EXISTS idx_sections_book ON book_sections(book_id, section_index)`);

// ─── reading_progress ────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS reading_progress (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER NOT NULL,
    book_id         INTEGER NOT NULL,
    location_cfi    TEXT,
    section_id      INTEGER,
    section_index   INTEGER,
    section_href    TEXT,
    fraction        REAL,
    scroll_position INTEGER DEFAULT 0,
    started_at      DATETIME,
    last_read_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
    finished_at     DATETIME,
    is_completed    BOOLEAN DEFAULT FALSE,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (book_id) REFERENCES books(id),
    UNIQUE(user_id, book_id)
  )
`);

// ─── bookmarks ───────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS bookmarks (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL,
    book_id      INTEGER NOT NULL,
    label        TEXT,
    location_cfi TEXT NOT NULL,
    section_id   INTEGER,
    created_at   DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (book_id) REFERENCES books(id)
  )
`);

// ─── annotations ─────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS annotations (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL,
    book_id      INTEGER NOT NULL,
    type         TEXT NOT NULL,
    location_cfi TEXT NOT NULL,
    section_id   INTEGER,
    text         TEXT,
    note         TEXT,
    style        TEXT,
    color        TEXT,
    created_at   DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at   DATETIME DEFAULT CURRENT_TIMESTAMP,
    deleted_at   DATETIME,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (book_id) REFERENCES books(id)
  )
`);

// ─── user_settings ───────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS user_settings (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER UNIQUE NOT NULL,
    theme        TEXT DEFAULT 'light',
    font_family  TEXT,
    font_size    INTEGER DEFAULT 16,
    line_height  REAL DEFAULT 1.5,
    margin_size  INTEGER DEFAULT 20,
    scroll_mode  BOOLEAN DEFAULT FALSE,
    text_align   TEXT DEFAULT 'justify',
    hyphenation  BOOLEAN DEFAULT TRUE,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`);

// ─── indexes ─────────────────────────────────────────────────────────────────

db.exec(`CREATE INDEX IF NOT EXISTS idx_books_user ON books(user_id, deleted_at)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_library ON books(library_id, deleted_at)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_progress_user_book ON reading_progress(user_id, book_id)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_annotations_user_book ON annotations(user_id, book_id, deleted_at)`);

// ─── libraries ───────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS libraries (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    slug        TEXT NOT NULL UNIQUE,
    description TEXT,
    icon        TEXT,
    sort_order  INTEGER DEFAULT 0,
    root_path   TEXT,
    created_at  TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
  )
`);

// Add root_path to existing libraries tables
try { db.exec(`ALTER TABLE libraries ADD COLUMN root_path TEXT`); } catch {}

// ─── categories ──────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS categories (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    library_id  INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
    parent_id   INTEGER REFERENCES categories(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    slug        TEXT NOT NULL,
    description TEXT,
    sort_order  INTEGER DEFAULT 0,
    created_at  TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
    UNIQUE(library_id, slug)
  )
`);

// ─── books_to_categories ─────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS books_to_categories (
    book_id     INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    PRIMARY KEY (book_id, category_id)
  )
`);

db.exec(`CREATE INDEX IF NOT EXISTS idx_categories_library ON categories(library_id, parent_id)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_to_cats ON books_to_categories(category_id)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_to_cats_book ON books_to_categories(book_id)`);

// ─── scan_jobs ───────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS scan_jobs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    library_id      INTEGER NOT NULL,
    status          TEXT NOT NULL DEFAULT 'pending',
    total_files     INTEGER DEFAULT 0,
    processed_files INTEGER DEFAULT 0,
    added           INTEGER DEFAULT 0,
    updated         INTEGER DEFAULT 0,
    moved           INTEGER DEFAULT 0,
    removed         INTEGER DEFAULT 0,
    errors          INTEGER DEFAULT 0,
    error_log       TEXT,
    started_at      TEXT,
    completed_at    TEXT,
    created_at      TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (library_id) REFERENCES libraries(id)
  )
`);

db.exec(`CREATE INDEX IF NOT EXISTS idx_scan_jobs_library ON scan_jobs(library_id, status)`);

// ─── libraries.type column ──────────────────────────────────────────────────
try { db.exec(`ALTER TABLE libraries ADD COLUMN type TEXT DEFAULT 'filesystem'`); } catch {}

// ─── inpx_sources ───────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS inpx_sources (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    library_id      INTEGER NOT NULL,
    name            TEXT NOT NULL,
    inpx_file       TEXT NOT NULL,
    archives_path   TEXT NOT NULL,
    file_hash       TEXT,
    total_books     INTEGER DEFAULT 0,
    collection_info TEXT,
    version_info    TEXT,
    last_imported_at TEXT,
    created_at      TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (library_id) REFERENCES libraries(id) ON DELETE CASCADE
  )
`);

db.exec(`CREATE INDEX IF NOT EXISTS idx_inpx_sources_library_id ON inpx_sources(library_id)`);

// ─── inpx_inp_cache ─────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS inpx_inp_cache (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id       INTEGER NOT NULL,
    inp_filename    TEXT NOT NULL,
    content_hash    TEXT NOT NULL,
    book_count      INTEGER DEFAULT 0,
    entry_path      TEXT,
    entry_crc32     INTEGER,
    compressed_size INTEGER,
    uncompressed_size INTEGER,
    pipeline_version INTEGER NOT NULL DEFAULT 0,
    structure_hash  TEXT,
    status          TEXT NOT NULL DEFAULT 'completed',
    error_count     INTEGER NOT NULL DEFAULT 0,
    last_job_id     INTEGER,
    last_imported_at TEXT,
    UNIQUE(source_id, inp_filename),
    FOREIGN KEY (source_id) REFERENCES inpx_sources(id) ON DELETE CASCADE
  )
`);

db.exec(`CREATE INDEX IF NOT EXISTS idx_inpx_inp_cache_source_id ON inpx_inp_cache(source_id)`);

// ─── INPX columns in books ─────────────────────────────────────────────────

try { db.exec(`ALTER TABLE books ADD COLUMN authors TEXT`); } catch {}
try { db.exec(`ALTER TABLE books ADD COLUMN inpx_source_id INTEGER`); } catch {}
try { db.exec(`ALTER TABLE books ADD COLUMN inpx_lib_id TEXT`); } catch {}
try { db.exec(`ALTER TABLE books ADD COLUMN inpx_folder TEXT`); } catch {}
try { db.exec(`ALTER TABLE books ADD COLUMN inpx_filename TEXT`); } catch {}
try { db.exec(`ALTER TABLE books ADD COLUMN inpx_inside_no INTEGER`); } catch {}
try { db.exec(`ALTER TABLE books ADD COLUMN inpx_source_name TEXT`); } catch {}
try { db.exec(`ALTER TABLE books ADD COLUMN inpx_rate INTEGER DEFAULT 0`); } catch {}
try { db.exec(`ALTER TABLE books ADD COLUMN keywords TEXT`); } catch {}
try { db.exec(`ALTER TABLE books ADD COLUMN year INTEGER`); } catch {}

db.exec(`CREATE INDEX IF NOT EXISTS idx_books_inpx_source_id ON books(inpx_source_id)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_inpx_lib_id ON books(inpx_lib_id)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_inpx_folder ON books(inpx_folder)`);

// ─── Normalized reference tables (enum) ─────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS enum_authors (
    id   INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS enum_genres (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL UNIQUE,
    group_name TEXT
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS enum_series (
    id   INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS enum_keywords (
    id   INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS enum_languages (
    id   INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE
  )
`);

// ─── Junction tables (many-to-many) ─────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS book_authors (
    book_id   INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    author_id INTEGER NOT NULL REFERENCES enum_authors(id),
    position  INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (book_id, author_id)
  )
`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_book_authors_author ON book_authors(author_id)`);

db.exec(`
  CREATE TABLE IF NOT EXISTS book_genres (
    book_id  INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    genre_id INTEGER NOT NULL REFERENCES enum_genres(id),
    PRIMARY KEY (book_id, genre_id)
  )
`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_book_genres_genre ON book_genres(genre_id)`);

db.exec(`
  CREATE TABLE IF NOT EXISTS book_keywords (
    book_id    INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    keyword_id INTEGER NOT NULL REFERENCES enum_keywords(id),
    PRIMARY KEY (book_id, keyword_id)
  )
`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_book_keywords_keyword ON book_keywords(keyword_id)`);

// ─── FK columns in books ────────────────────────────────────────────────────

try { db.exec(`ALTER TABLE books ADD COLUMN series_id INTEGER REFERENCES enum_series(id)`); } catch {}
try { db.exec(`ALTER TABLE books ADD COLUMN language_id INTEGER REFERENCES enum_languages(id)`); } catch {}

db.exec(`CREATE INDEX IF NOT EXISTS idx_books_series_id ON books(series_id)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_language_id ON books(language_id)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_file_path ON books(file_path)`);

// ─── Partial indexes for paginated sort (avoid full-table sort on 575K rows) ─
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_active_updated ON books(library_id, updated_at) WHERE deleted_at IS NULL`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_active_dateadded ON books(library_id, date_added) WHERE deleted_at IS NULL`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_active_title ON books(library_id, title) WHERE deleted_at IS NULL`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_active_author ON books(library_id, author, title) WHERE deleted_at IS NULL`);

// ─── FTS5 full-text search ──────────────────────────────────────────────────

try {
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS books_fts USING fts5(
      title,
      author_text,
      series_text,
      content='books',
      content_rowid='id',
      tokenize='unicode61 remove_diacritics 2'
    )
  `);
} catch {}

// ─── Data migration: populate new tables from existing JSON columns ─────────
{
  const hasMigrated = (db.prepare(
    `SELECT COUNT(*) as c FROM enum_authors`
  ).get() as { c: number }).c;

  const bookCount = (db.prepare(
    `SELECT COUNT(*) as c FROM books`
  ).get() as { c: number }).c;

  if (hasMigrated === 0 && bookCount > 0) {
    console.log(`Migrating ${bookCount} books to normalized schema...`);
    const t0 = Date.now();

    // Prepared statements for enum inserts
    const insertAuthor = db.prepare(`INSERT OR IGNORE INTO enum_authors (name) VALUES (?)`);
    const getAuthorId = db.prepare(`SELECT id FROM enum_authors WHERE name = ?`);
    const insertGenre = db.prepare(`INSERT OR IGNORE INTO enum_genres (name, group_name) VALUES (?, ?)`);
    const getGenreId = db.prepare(`SELECT id FROM enum_genres WHERE name = ?`);
    const insertSeries = db.prepare(`INSERT OR IGNORE INTO enum_series (name) VALUES (?)`);
    const getSeriesId = db.prepare(`SELECT id FROM enum_series WHERE name = ?`);
    const insertKeyword = db.prepare(`INSERT OR IGNORE INTO enum_keywords (name) VALUES (?)`);
    const getKeywordId = db.prepare(`SELECT id FROM enum_keywords WHERE name = ?`);
    const insertLanguage = db.prepare(`INSERT OR IGNORE INTO enum_languages (code) VALUES (?)`);
    const getLanguageId = db.prepare(`SELECT id FROM enum_languages WHERE code = ?`);

    const insertBookAuthor = db.prepare(
      `INSERT OR IGNORE INTO book_authors (book_id, author_id, position) VALUES (?, ?, ?)`
    );
    const insertBookGenre = db.prepare(
      `INSERT OR IGNORE INTO book_genres (book_id, genre_id) VALUES (?, ?)`
    );
    const insertBookKeyword = db.prepare(
      `INSERT OR IGNORE INTO book_keywords (book_id, keyword_id) VALUES (?, ?)`
    );
    const updateBookFK = db.prepare(
      `UPDATE books SET series_id = ?, language_id = ? WHERE id = ?`
    );

    // Genre group map (display name → group name) — parsed from genres.lst
    const GENRE_GROUPS: Record<string, string> = {};
    try {
      const genresLst = readFileSync(join(rootDir, 'genres.lst'), 'utf-8');
      const groupNames: Record<string, string> = {};
      for (const line of genresLst.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const parts = trimmed.split('|');
        if (parts.length < 3) continue;
        const [codes, groupCode, displayName] = parts;
        if (!groupCode) {
          // Group definition: code||GroupName
          groupNames[codes] = displayName;
        }
      }
      for (const line of genresLst.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const parts = trimmed.split('|');
        if (parts.length < 3) continue;
        const [, groupCode, displayName] = parts;
        if (groupCode && groupNames[groupCode]) {
          GENRE_GROUPS[displayName] = groupNames[groupCode];
        }
      }
    } catch {
      // genres.lst not found — group_name will be NULL
    }

    const BATCH = 5000;
    let processed = 0;

    // Process in batches
    const totalBooks = bookCount;
    let lastId = 0;

    while (true) {
      const rows = db.prepare(`
        SELECT id, author, authors, genres, keywords, series, language
        FROM books WHERE id > ? ORDER BY id LIMIT ?
      `).all(lastId, BATCH) as any[];

      if (rows.length === 0) break;

      db.transaction(() => {
        for (const row of rows) {
          // --- Authors ---
          let authorNames: string[] = [];
          if (row.authors) {
            try {
              const arr = JSON.parse(row.authors);
              if (Array.isArray(arr)) authorNames = arr.filter(Boolean);
            } catch {}
          }
          if (authorNames.length === 0 && row.author) {
            authorNames = [row.author];
          }
          for (let i = 0; i < authorNames.length; i++) {
            insertAuthor.run(authorNames[i]);
            const aid = (getAuthorId.get(authorNames[i]) as { id: number }).id;
            insertBookAuthor.run(row.id, aid, i);
          }

          // --- Genres ---
          if (row.genres) {
            try {
              const arr = JSON.parse(row.genres);
              if (Array.isArray(arr)) {
                for (const g of arr) {
                  if (!g) continue;
                  insertGenre.run(g, GENRE_GROUPS[g] || null);
                  const gid = (getGenreId.get(g) as { id: number }).id;
                  insertBookGenre.run(row.id, gid);
                }
              }
            } catch {}
          }

          // --- Keywords ---
          if (row.keywords) {
            try {
              const arr = JSON.parse(row.keywords);
              if (Array.isArray(arr)) {
                for (const k of arr) {
                  if (!k) continue;
                  insertKeyword.run(k);
                  const kid = (getKeywordId.get(k) as { id: number }).id;
                  insertBookKeyword.run(row.id, kid);
                }
              }
            } catch {}
          }

          // --- Series FK ---
          let seriesId: number | null = null;
          if (row.series) {
            insertSeries.run(row.series);
            seriesId = (getSeriesId.get(row.series) as { id: number }).id;
          }

          // --- Language FK ---
          let languageId: number | null = null;
          if (row.language) {
            insertLanguage.run(row.language);
            languageId = (getLanguageId.get(row.language) as { id: number }).id;
          }

          updateBookFK.run(seriesId, languageId, row.id);
        }
      })();

      lastId = rows[rows.length - 1].id;
      processed += rows.length;
      if (processed % 50000 === 0 || processed === totalBooks) {
        console.log(`  ... ${processed}/${totalBooks} books migrated`);
      }
    }

    // --- Populate FTS5 ---
    console.log('Building full-text search index...');
    db.exec(`
      INSERT INTO books_fts (rowid, title, author_text, series_text)
      SELECT b.id, b.title, COALESCE(b.author, ''), COALESCE(b.series, '')
      FROM books b WHERE b.deleted_at IS NULL
    `);

    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    const authorCount = (db.prepare(`SELECT COUNT(*) as c FROM enum_authors`).get() as { c: number }).c;
    const genreCount = (db.prepare(`SELECT COUNT(*) as c FROM enum_genres`).get() as { c: number }).c;
    const seriesCount = (db.prepare(`SELECT COUNT(*) as c FROM enum_series`).get() as { c: number }).c;
    const kwCount = (db.prepare(`SELECT COUNT(*) as c FROM enum_keywords`).get() as { c: number }).c;
    const langCount = (db.prepare(`SELECT COUNT(*) as c FROM enum_languages`).get() as { c: number }).c;
    console.log(`✅ Migration completed in ${elapsed}s:`);
    console.log(`   ${authorCount} authors, ${genreCount} genres, ${seriesCount} series, ${kwCount} keywords, ${langCount} languages`);
  }
}

// ─── Seed: default libraries ──────────────────────────────────────────────────

const libCount = (db.prepare(`SELECT COUNT(*) as c FROM libraries`).get() as { c: number }).c;
if (libCount === 0) {
  const insertLib = db.prepare(
    `INSERT INTO libraries (name, slug, icon, sort_order, root_path) VALUES (?, ?, ?, ?, ?)`
  );
  insertLib.run('Художественная литература', 'fiction',   '📖', 0, 'libraries/fiction');
  insertLib.run('Научная литература',         'science',   '🔬', 1, 'libraries/science');
  insertLib.run('Учебники',                   'textbooks', '🎓', 2, 'libraries/textbooks');
  insertLib.run('Журналы',                    'magazines', '📰', 3, 'libraries/magazines');
  console.log('✅ Seeded default libraries');
} else {
  // Set root_path for existing libraries that don't have one
  const libs = db.prepare(`SELECT id, slug FROM libraries WHERE root_path IS NULL`).all() as any[];
  const updateRootPath = db.prepare(`UPDATE libraries SET root_path = ? WHERE id = ?`);
  for (const lib of libs) {
    updateRootPath.run(`libraries/${lib.slug}`, lib.id);
  }
  if (libs.length > 0) {
    console.log(`✅ Set root_path for ${libs.length} existing libraries`);
  }
}

// Create library directories
const allLibs = db.prepare(`SELECT slug, root_path FROM libraries`).all() as any[];
for (const lib of allLibs) {
  const rootPath = lib.root_path || `libraries/${lib.slug}`;
  mkdirSync(join(dataDir, rootPath, '_unsorted'), { recursive: true });
}

// ─── Drop old JSON columns (authors, genres, keywords) ─────────────────────
// These are now served from junction tables (book_authors, book_genres, book_keywords)

function columnExists(table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return cols.some(c => c.name === column);
}

for (const col of ['authors', 'genres', 'keywords']) {
  if (columnExists('books', col)) {
    console.log(`Dropping column books.${col}...`);
    db.exec(`ALTER TABLE books DROP COLUMN ${col}`);
  }
}

// ─── Phase 1: Drop redundant indexes and text columns ───────────────────────

// 1.1 idx_books_hash is redundant with sqlite_autoindex_books_1 (UNIQUE)
db.exec(`DROP INDEX IF EXISTS idx_books_hash`);
// 1.2 idx_books_author — sort works without index at LIMIT 48
db.exec(`DROP INDEX IF EXISTS idx_books_author`);
// 1.3 idx_books_series — idx_books_series_id covers FK lookups
db.exec(`DROP INDEX IF EXISTS idx_books_series`);

// 1.4–1.6 Drop denormalized text columns (now served via FK JOINs)
for (const col of ['series', 'language', 'inpx_source_name']) {
  if (columnExists('books', col)) {
    console.log(`Dropping books.${col}...`);
    db.exec(`ALTER TABLE books DROP COLUMN ${col}`);
  }
}

// ─── Phase 2: Normalize inpx_folder → enum_inpx_folders FK ─────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS enum_inpx_folders (
    id   INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  )
`);

try { db.exec(`ALTER TABLE books ADD COLUMN inpx_folder_id INTEGER REFERENCES enum_inpx_folders(id)`); } catch {}
db.exec(`CREATE INDEX IF NOT EXISTS idx_books_inpx_folder_id ON books(inpx_folder_id)`);

if (columnExists('books', 'inpx_folder')) {
  console.log('Normalizing inpx_folder...');
  db.exec(`INSERT OR IGNORE INTO enum_inpx_folders (name) SELECT DISTINCT inpx_folder FROM books WHERE inpx_folder IS NOT NULL`);
  db.exec(`UPDATE books SET inpx_folder_id = (SELECT id FROM enum_inpx_folders WHERE name = books.inpx_folder) WHERE inpx_folder IS NOT NULL`);
  db.exec(`DROP INDEX IF EXISTS idx_books_inpx_folder`);
  db.exec(`ALTER TABLE books DROP COLUMN inpx_folder`);
  console.log('✅ inpx_folder normalized');
}

// ─── book_materials ───────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS book_materials (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id           INTEGER NOT NULL,
    user_id           INTEGER,

    type              TEXT NOT NULL CHECK(type IN ('file', 'image', 'audio', 'video', 'link')),
    title             TEXT NOT NULL,
    description       TEXT,

    file_path         TEXT,
    file_size         INTEGER,
    mime_type         TEXT,
    original_filename TEXT,

    url               TEXT,

    section_index     INTEGER,
    page_number       INTEGER,
    progress_percent  REAL,
    location_cfi      TEXT,

    sort_order        INTEGER DEFAULT 0,
    created_at        DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at        DATETIME DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
  );
  CREATE INDEX IF NOT EXISTS idx_book_materials_book ON book_materials(book_id);
  CREATE INDEX IF NOT EXISTS idx_book_materials_progress ON book_materials(book_id, progress_percent);
`);

mkdirSync(join(dataDir, 'materials'), { recursive: true });

// VACUUM to reclaim space from dropped columns/indexes
console.log('Running VACUUM...');
db.exec('VACUUM');

// Update query planner statistics
console.log('Running ANALYZE...');
db.exec('ANALYZE');

// ─────────────────────────────────────────────────────────────────────────────

console.log('✅ Migrations completed successfully!');
console.log(`Database: ${dbPath}`);

db.close();
