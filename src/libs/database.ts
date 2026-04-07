import Database from 'better-sqlite3';
import { join } from 'path';

/** Replace ё→е / Ё→Е so FTS and search treat them identically */
export function normalizeYo(s: string): string {
  return s.replace(/ё/g, 'е').replace(/Ё/g, 'Е');
}

/** Precompute natural sort key: lowercase + zero-pad numbers for index-friendly sorting */
export function naturalSortKey(s: string | null | undefined): string {
  if (s == null) return '';
  return s.toLowerCase().replace(/\d+/g, (m) => m.padStart(20, '0'));
}

// @ts-ignore - better-sqlite3 имеет типы
let db: Database | null = null;

// @ts-ignore - better-sqlite3 имеет типы
export function getDb(): Database {
  if (!db) {
    const dbPath = process.env.DATABASE_PATH || join(process.cwd(), 'data', 'library.db');
    db = new Database(dbPath);
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('busy_timeout = 5000');  // wait up to 5s for DB lock (import worker + main thread)
    db.pragma('cache_size = -64000');   // 64 MB
    db.pragma('temp_store = MEMORY');
    db.pragma('mmap_size = 268435456'); // 256 MB
    db.pragma('foreign_keys = ON');

    // Natural sort collation: treats embedded numbers numerically
    // e.g. "Тактик 2" < "Тактик 10" instead of lexicographic "Тактик 10" < "Тактик 2"
    db.function('NATURAL_SORT_KEY', (s: unknown) => {
      if (s == null) return '';
      return String(s).toLowerCase().replace(/\d+/g, (m) => m.padStart(20, '0'));
    });

    // Auto-create tables added after initial schema
    db.exec(`
      CREATE TABLE IF NOT EXISTS library_filter_cache (
        library_id       INTEGER PRIMARY KEY,
        genres_json      TEXT NOT NULL DEFAULT '[]',
        genre_groups_json TEXT,
        author_count     INTEGER NOT NULL DEFAULT 0,
        series_count     INTEGER NOT NULL DEFAULT 0,
        tag_count        INTEGER NOT NULL DEFAULT 0,
        book_count       INTEGER NOT NULL DEFAULT 0,
        computed_at      INTEGER NOT NULL DEFAULT 0
      )
    `);
    // Add column if table existed without it
    try { db.exec(`ALTER TABLE library_filter_cache ADD COLUMN genre_groups_json TEXT`); } catch {};

    // SQL helper: normalize ё→е for FTS inserts done in pure SQL (e.g. INPX bulk rebuild)
    db.function('NORMALIZE_YO', (s: unknown) => {
      if (s == null) return '';
      return normalizeYo(String(s));
    });

    // Migrate: add title_sort / author_sort columns for index-backed natural sort
    try { db.exec(`ALTER TABLE books ADD COLUMN title_sort TEXT NOT NULL DEFAULT ''`); } catch {}
    try { db.exec(`ALTER TABLE books ADD COLUMN author_sort TEXT NOT NULL DEFAULT ''`); } catch {}

    // Backfill if empty (one-time migration)
    const needsBackfill = (db.prepare(
      `SELECT 1 FROM books WHERE title_sort = '' LIMIT 1`
    ).get()) != null;
    if (needsBackfill) {
      console.log('[DB] Backfilling title_sort / author_sort...');
      db.exec(`UPDATE books SET title_sort = NATURAL_SORT_KEY(title), author_sort = NATURAL_SORT_KEY(COALESCE(author, ''))`);
      console.log('[DB] Backfill complete.');
    }

    // Create indexes for natural sort (idempotent)
    db.exec(`CREATE INDEX IF NOT EXISTS idx_books_lib_titlesort ON books(library_id, title_sort, id) WHERE deleted_at IS NULL`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_books_lib_authorsort ON books(library_id, author_sort, title_sort, id) WHERE deleted_at IS NULL`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_books_lib_year ON books(library_id, year DESC, id) WHERE deleted_at IS NULL`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_books_lib_dateadded ON books(library_id, date_added DESC, id) WHERE deleted_at IS NULL`);

    // user_reading_list — закладки пользователя с типом (reading/want_to_read/read/not_interested)
    db.exec(`
      CREATE TABLE IF NOT EXISTS user_reading_list (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        book_id    INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        status     TEXT NOT NULL DEFAULT 'want_to_read',
        created_at INTEGER DEFAULT (unixepoch()),
        updated_at INTEGER DEFAULT (unixepoch()),
        UNIQUE(user_id, book_id)
      )
    `);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_reading_list_user ON user_reading_list(user_id, status)`);

    // Auto-create book_materials table (added in v3)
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
  }
  return db;
}

export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}
