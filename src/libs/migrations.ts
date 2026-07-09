/**
 * Database migrations.
 *
 * Version tracking: SQLite PRAGMA user_version (stored in the DB header, no extra table needed).
 *
 * Rules:
 *   - Every migration must be idempotent (safe to re-run on a DB that already has the change).
 *   - Increment CURRENT_DB_VERSION when adding a new migration.
 *   - create-db.ts sets user_version = CURRENT_DB_VERSION for fresh installs.
 *   - getDb() calls runMigrations() on every startup; only pending migrations execute.
 *
 * Adding a migration:
 *   1. Add a new object at the end of MIGRATIONS with version = CURRENT_DB_VERSION + 1.
 *   2. Increment CURRENT_DB_VERSION.
 *   3. Update create-db.ts (the CREATE TABLE statement if the table is new, or add the column).
 */

import type Database from 'better-sqlite3';

type Db = InstanceType<typeof Database> | any;

export const CURRENT_DB_VERSION = 9;

// ─── Custom SQL functions ────────────────────────────────────────────────────
// Registered here so both getDb() and CLI scripts share the same implementation.

/** Register application-level SQL scalar functions on a database connection. */
export function registerDbFunctions(db: Db): void {
  // Natural sort key: lowercase + zero-pad numbers so "Том 2" < "Том 10"
  db.function('NATURAL_SORT_KEY', (s: unknown) => {
    if (s == null) return '';
    return String(s).toLowerCase().replace(/\d+/g, (m: string) => m.padStart(20, '0'));
  });

  // Normalize ё→е for FTS consistency (used in INPX bulk SQL rebuilds)
  db.function('NORMALIZE_YO', (s: unknown) => {
    if (s == null) return '';
    return String(s).replace(/ё/g, 'е').replace(/Ё/g, 'Е');
  });
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function hasColumn(db: Db, table: string, column: string): boolean {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[])
    .some((c) => c.name === column);
}

function hasTable(db: Db, table: string): boolean {
  return db.prepare(`
    SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?
  `).get(table) != null;
}

// ─── Migration definitions ───────────────────────────────────────────────────

interface Migration {
  version: number;
  description: string;
  up: (db: Db) => void;
}

const MIGRATIONS: Migration[] = [
  // ─── v1: cover_found on book_source_catalog ───────────────────────────────
  // Tracks per-source cover existence so /api/covers can skip confirmed-empty
  // sources on subsequent requests (avoids repeated archive scans on 1M+ books).
  {
    version: 1,
    description: 'book_source_catalog: add cover_found + index',
    up: (db) => {
      if (!hasColumn(db, 'book_source_catalog', 'cover_found')) {
        db.exec(`ALTER TABLE book_source_catalog ADD COLUMN cover_found INTEGER`);
      }
      db.exec(`CREATE INDEX IF NOT EXISTS idx_bsc_cover_found ON book_source_catalog(book_id, cover_found)`);
    },
  },

  // ─── v2: natural-sort columns on books ───────────────────────────────────
  // title_sort / author_sort store pre-computed lowercase+zero-padded sort keys
  // so listing queries can use covering indexes instead of per-row LOWER() calls.
  {
    version: 2,
    description: 'books: add title_sort / author_sort + covering sort indexes',
    up: (db) => {
      if (!hasColumn(db, 'books', 'title_sort')) {
        db.exec(`ALTER TABLE books ADD COLUMN title_sort TEXT NOT NULL DEFAULT ''`);
      }
      if (!hasColumn(db, 'books', 'author_sort')) {
        db.exec(`ALTER TABLE books ADD COLUMN author_sort TEXT NOT NULL DEFAULT ''`);
      }

      // One-time backfill for existing rows (requires NATURAL_SORT_KEY to be registered)
      const needsBackfill =
        db.prepare(`SELECT 1 FROM books WHERE title_sort = '' LIMIT 1`).get() != null;
      if (needsBackfill) {
        console.log('[migrations] Backfilling title_sort / author_sort…');
        db.exec(`
          UPDATE books
          SET title_sort  = NATURAL_SORT_KEY(title),
              author_sort = NATURAL_SORT_KEY(COALESCE(author, ''))
        `);
        console.log('[migrations] Backfill complete.');
      }

      db.exec(`CREATE INDEX IF NOT EXISTS idx_books_lib_titlesort  ON books(library_id, title_sort, id)              WHERE deleted_at IS NULL`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_books_lib_authorsort ON books(library_id, author_sort, title_sort, id) WHERE deleted_at IS NULL`);
    },
  },

  // ─── v3: user_reading_list ────────────────────────────────────────────────
  {
    version: 3,
    description: 'user_reading_list table',
    up: (db) => {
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
    },
  },

  // ─── v4: book_materials ───────────────────────────────────────────────────
  {
    version: 4,
    description: 'book_materials table',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS book_materials (
          id                INTEGER PRIMARY KEY AUTOINCREMENT,
          book_id           INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          user_id           INTEGER REFERENCES users(id) ON DELETE SET NULL,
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
          created_at        INTEGER DEFAULT (unixepoch()),
          updated_at        INTEGER DEFAULT (unixepoch())
        )
      `);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_book_materials_book     ON book_materials(book_id)`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_book_materials_progress ON book_materials(book_id, progress_percent)`);
    },
  },

  // ─── v5: import_jobs.current_stage ───────────────────────────────────────
  // Human-readable phase text shown in the UI during an active import.
  {
    version: 5,
    description: 'import_jobs: add current_stage',
    up: (db) => {
      if (!hasColumn(db, 'import_jobs', 'current_stage')) {
        db.exec(`ALTER TABLE import_jobs ADD COLUMN current_stage TEXT`);
      }
    },
  },

  // ─── v6: library_filter_cache.genre_groups_json ──────────────────────────
  // Cached genre-group breakdown for the filter sidebar (avoids expensive GROUP BY scans).
  {
    version: 6,
    description: 'library_filter_cache: add genre_groups_json',
    up: (db) => {
      if (!hasColumn(db, 'library_filter_cache', 'genre_groups_json')) {
        db.exec(`ALTER TABLE library_filter_cache ADD COLUMN genre_groups_json TEXT`);
      }
    },
  },

  // ─── v7: filesystem cover tracking + catalog cover_filename ──────────────
  // book_source_filesystem: stores cover_filename per book-source link so the
  // cover API can resolve covers by exact filename instead of fragile title-based
  // lookups. Mirrors the pattern of other book_source_* tables.
  //
  // book_source_catalog.cover_filename: stores the actual cover filename found
  // in the catalog covers directory (avoids repeated archive entry enumeration).
  {
    version: 7,
    description: 'book_source_filesystem table + book_source_catalog.cover_filename',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS book_source_filesystem (
          book_id        INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          source_id      INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
          cover_filename TEXT,
          PRIMARY KEY (book_id, source_id)
        )
      `);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_bsfs_book ON book_source_filesystem(book_id)`);

      if (!hasColumn(db, 'book_source_catalog', 'cover_filename')) {
        db.exec(`ALTER TABLE book_source_catalog ADD COLUMN cover_filename TEXT`);
      }
    },
  },

  // ─── v8: admin_jobs ──────────────────────────────────────────────────────
  // Shared background task table for admin-only long-running operations such
  // as exports, storage maintenance and future bulk actions.
  {
    version: 8,
    description: 'admin_jobs table',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_jobs (
          id              INTEGER PRIMARY KEY AUTOINCREMENT,
          kind            TEXT NOT NULL,
          status          TEXT NOT NULL DEFAULT 'pending',
          payload_json    TEXT,
          result_json     TEXT,
          total_items     INTEGER NOT NULL DEFAULT 0,
          processed_items INTEGER NOT NULL DEFAULT 0,
          error_log       TEXT,
          current_stage   TEXT,
          started_at      INTEGER,
          completed_at    INTEGER,
          created_at      INTEGER NOT NULL DEFAULT (unixepoch())
        )
      `);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_admin_jobs_kind_status ON admin_jobs(kind, status, created_at DESC)`);
    },
  },

  // ─── v9: single canonical book library ───────────────────────────────────
  // books.library_id is the source of truth. book_library_memberships remains
  // as a one-row-per-book compatibility mirror for older code paths and data.
  {
    version: 9,
    description: 'book library assignment: canonical books.library_id + single membership mirror',
    up: (db) => {
      if (!hasColumn(db, 'books', 'library_id')) {
        db.exec(`ALTER TABLE books ADD COLUMN library_id INTEGER REFERENCES libraries(id)`);
      }

      if (!hasTable(db, 'book_library_memberships')) {
        db.exec(`
          CREATE TABLE book_library_memberships (
            book_id    INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
            library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
            is_primary INTEGER NOT NULL DEFAULT 1,
            added_at   INTEGER NOT NULL DEFAULT (unixepoch()),
            PRIMARY KEY (book_id, library_id)
          )
        `);
      }
      if (!hasColumn(db, 'book_library_memberships', 'is_primary')) {
        db.exec(`ALTER TABLE book_library_memberships ADD COLUMN is_primary INTEGER NOT NULL DEFAULT 1`);
      }
      if (!hasColumn(db, 'book_library_memberships', 'added_at')) {
        db.exec(`ALTER TABLE book_library_memberships ADD COLUMN added_at INTEGER`);
        db.exec(`UPDATE book_library_memberships SET added_at = unixepoch() WHERE added_at IS NULL`);
      }

      db.exec(`
        UPDATE books
        SET library_id = NULL
        WHERE library_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM libraries l WHERE l.id = books.library_id)
      `);

      db.exec(`
        UPDATE books
        SET library_id = (
          SELECT blm.library_id
          FROM book_library_memberships blm
          WHERE blm.book_id = books.id
            AND EXISTS (SELECT 1 FROM libraries l WHERE l.id = blm.library_id)
          ORDER BY blm.is_primary DESC, blm.added_at ASC, blm.library_id ASC
          LIMIT 1
        )
        WHERE library_id IS NULL
          AND EXISTS (
            SELECT 1
            FROM book_library_memberships blm
            WHERE blm.book_id = books.id
              AND EXISTS (SELECT 1 FROM libraries l WHERE l.id = blm.library_id)
          )
      `);

      db.exec(`DROP TABLE IF EXISTS book_library_memberships_single`);
      db.exec(`
        CREATE TABLE book_library_memberships_single (
          book_id    INTEGER PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
          library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
          is_primary INTEGER NOT NULL DEFAULT 1,
          added_at   INTEGER NOT NULL DEFAULT (unixepoch())
        )
      `);
      db.exec(`
        INSERT OR REPLACE INTO book_library_memberships_single (book_id, library_id, is_primary, added_at)
        SELECT
          b.id,
          b.library_id,
          1,
          COALESCE(
            (SELECT MIN(blm.added_at) FROM book_library_memberships blm WHERE blm.book_id = b.id),
            unixepoch()
          )
        FROM books b
        WHERE b.library_id IS NOT NULL
      `);
      db.exec(`DROP TABLE book_library_memberships`);
      db.exec(`ALTER TABLE book_library_memberships_single RENAME TO book_library_memberships`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_blm_library ON book_library_memberships(library_id, book_id)`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_books_lib_active ON books(library_id) WHERE deleted_at IS NULL`);
    },
  },
];

// ─── Runner ──────────────────────────────────────────────────────────────────

/**
 * Apply all pending migrations to `db`.
 *
 * Reads PRAGMA user_version, runs each migration whose version > current,
 * and bumps user_version inside the same transaction.
 *
 * Requires registerDbFunctions() to have been called first (NATURAL_SORT_KEY
 * is used by migration v2).
 */
export function runMigrations(db: Db): void {
  const current = db.pragma('user_version', { simple: true }) as number;

  if (current >= CURRENT_DB_VERSION) return;

  const pending = MIGRATIONS.filter((m) => m.version > current);
  console.log(`[migrations] Schema v${current} → v${CURRENT_DB_VERSION} (${pending.length} pending)`);

  for (const m of pending) {
    db.transaction(() => {
      m.up(db);
      db.pragma(`user_version = ${m.version}`);
    })();
    console.log(`[migrations] ✓ v${m.version}: ${m.description}`);
  }
}
