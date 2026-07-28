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
import {
  BOOK_LIST_INDEXES,
  OBSOLETE_BOOK_INDEX_NAMES,
} from './databaseIndexCatalog';
import {
  isSafeTitleForDedup,
  normalizeIsbn,
  normText,
} from '../services/import/dedupKeyNormalizer';
import { physicalFileIdentityFromVirtualPath } from '../services/import/physicalFileIdentity';
import { seedBuiltinPeriodicals } from '../services/periodicals/periodicalDefinitions';

type Db = InstanceType<typeof Database> | any;

export const CURRENT_DB_VERSION = 33;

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

  // These functions build the disk-backed FastDedup lookup with exactly the
  // same keys as the in-memory implementation.
  db.function('NORMALIZE_DEDUP_TEXT', (s: unknown) => normText(String(s ?? '')));
  db.function('NORMALIZE_DEDUP_ISBN', (s: unknown) => normalizeIsbn(String(s ?? '')));
  db.function('IS_SAFE_TITLE_FOR_DEDUP', (s: unknown) => isSafeTitleForDedup(String(s ?? '')) ? 1 : 0);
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

function primaryKeyColumns(db: Db, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string; pk: number }[])
    .filter((column) => column.pk > 0)
    .sort((left, right) => left.pk - right.pk)
    .map((column) => column.name);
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

  // ─── v10: global lease for write-heavy background jobs ───────────────────
  // A bulk import temporarily changes global SQLite indexes, so different
  // sources cannot safely import concurrently even though their job rows are
  // distinct. The resource PK is an atomic cross-process mutex.
  {
    version: 10,
    description: 'background_locks: global lease for catalog write jobs',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS background_locks (
          resource     TEXT PRIMARY KEY,
          job_id       INTEGER NOT NULL REFERENCES import_jobs(id) ON DELETE CASCADE,
          acquired_at  INTEGER NOT NULL,
          heartbeat_at INTEGER NOT NULL,
          expires_at   INTEGER NOT NULL
        )
      `);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_background_locks_expires ON background_locks(expires_at)`);
    },
  },

  // ─── v11: self-contained FTS index ──────────────────────────────────────
  // books_fts used to declare books as its external content table while its
  // columns were named author_text and series_text. Those columns do not exist
  // in books, so ordinary reads such as COUNT(*) failed. The application has
  // always maintained this index explicitly, therefore an internal-content FTS
  // table is both correct and independent of the books table layout.
  {
    version: 11,
    description: 'books_fts: rebuild as self-contained FTS5 index',
    up: (db) => {
      db.exec(`DROP TABLE IF EXISTS books_fts`);
      db.exec(`
        CREATE VIRTUAL TABLE books_fts USING fts5(
          title,
          author_text,
          series_text,
          tokenize='unicode61 remove_diacritics 2'
        )
      `);
      db.exec(`
        INSERT INTO books_fts (rowid, title, author_text, series_text)
        SELECT
          b.id,
          NORMALIZE_YO(b.title),
          NORMALIZE_YO(COALESCE(b.author, '')),
          NORMALIZE_YO(COALESCE((
            SELECT es.name
            FROM book_series bs
            JOIN enum_series es ON es.id = bs.series_id
            WHERE bs.book_id = b.id
            ORDER BY bs.position
            LIMIT 1
          ), ''))
        FROM books b
        WHERE b.deleted_at IS NULL
      `);
    },
  },

  // ─── v12: indexed INPX identity lookup ─────────────────────────────────
  // Large imports no longer retain all INPX source IDs in the Node heap. This
  // index keeps source_id + empty-or-real folder + lib_id lookups fast when
  // FastDedup uses SQLite as its backing store.
  {
    version: 12,
    description: 'book_source_inpx: add identity lookup index',
    up: (db) => {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_bsi_identity_lookup
        ON book_source_inpx(source_id, IFNULL(folder, ''), lib_id)
      `);
    },
  },

  // ─── v13: one active INPX export ─────────────────────────────────────────
  // The API checks before creating a job, but two requests can pass that check
  // concurrently. A partial unique index makes the database the final guard.
  {
    version: 13,
    description: 'admin_jobs: allow only one active INPX export',
    up: (db) => {
      db.exec(`
        UPDATE admin_jobs
        SET
          status = 'failed',
          completed_at = unixepoch(),
          error_log = COALESCE(NULLIF(error_log, '') || char(10), '') || 'Superseded by a newer INPX export during migration'
        WHERE kind = 'inpx_export'
          AND status IN ('pending', 'running', 'cancelling')
          AND id <> COALESCE((
            SELECT id
            FROM admin_jobs
            WHERE kind = 'inpx_export' AND status IN ('pending', 'running', 'cancelling')
            ORDER BY created_at DESC, id DESC
            LIMIT 1
          ), -1)
      `);
      db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_jobs_one_active_inpx_export
        ON admin_jobs(kind)
        WHERE kind = 'inpx_export' AND status IN ('pending', 'running', 'cancelling')
      `);
    },
  },

  // ─── v14: exact book-list indexes and fresh planner statistics ─────────
  // The previous year/date indexes ended in id ASC while list queries use
  // year/date DESC, id DESC. More importantly, bulk import attempted ANALYZE as
  // a PRAGMA, leaving zero-cardinality sqlite_stat1 rows and unstable plans.
  {
    version: 14,
    description: 'book list indexes: exact sort direction + planner statistics',
    up: (db) => {
      const directionSensitiveIndexes = [
        'idx_books_list_by_date',
        'idx_books_list_by_year',
        'idx_books_lib_year',
        'idx_books_lib_dateadded',
      ];

      for (const name of [...directionSensitiveIndexes, ...OBSOLETE_BOOK_INDEX_NAMES]) {
        db.exec(`DROP INDEX IF EXISTS ${name}`);
      }
      for (const index of BOOK_LIST_INDEXES) {
        db.exec(index.createSql);
      }

      // ANALYZE is a SQL command, not a PRAGMA. Keeping it in the migration
      // makes the first post-upgrade request use real cardinality estimates.
      db.exec('ANALYZE');
    },
  },

  // ─── v15: generic catalog writer lease ──────────────────────────────
  // Filesystem scans mutate the same catalog as source imports, but the old
  // lock referenced import_jobs directly and could not represent a scan job.
  {
    version: 15,
    description: 'background_locks: generic owner for imports and filesystem scans',
    up: (db) => {
      db.exec(`DROP TABLE IF EXISTS background_locks_v15`);
      db.exec(`
        CREATE TABLE background_locks_v15 (
          resource     TEXT PRIMARY KEY,
          owner        TEXT NOT NULL,
          acquired_at  INTEGER NOT NULL,
          heartbeat_at INTEGER NOT NULL,
          expires_at   INTEGER NOT NULL
        )
      `);
      if (hasTable(db, 'background_locks')) {
        const lockColumns = db.prepare(`PRAGMA table_info(background_locks)`).all() as { name: string }[];
        if (lockColumns.some((column) => column.name === 'owner')) {
          db.exec(`
            INSERT OR REPLACE INTO background_locks_v15
              (resource, owner, acquired_at, heartbeat_at, expires_at)
            SELECT resource, owner, acquired_at, heartbeat_at, expires_at
            FROM background_locks
          `);
        } else if (lockColumns.some((column) => column.name === 'job_id')) {
          db.exec(`
            INSERT OR REPLACE INTO background_locks_v15
              (resource, owner, acquired_at, heartbeat_at, expires_at)
            SELECT resource, 'import:' || job_id, acquired_at, heartbeat_at, expires_at
            FROM background_locks
          `);
        }
        db.exec(`DROP TABLE background_locks`);
      }
      db.exec(`ALTER TABLE background_locks_v15 RENAME TO background_locks`);
      db.exec(`CREATE INDEX idx_background_locks_expires ON background_locks(expires_at)`);
    },
  },

  // ─── v16: INPX entry manifest cache ───────────────────────────────────
  // ZIP central-directory fingerprints let incremental imports skip an .inp
  // without decompressing and hashing its payload. Legacy rows intentionally
  // start at pipeline_version=0 and are verified once against content_hash.
  {
    version: 16,
    description: 'inpx_inp_cache: central-directory fingerprints and checkpoints',
    up: (db) => {
      const columns = [
        ['entry_path', 'TEXT'],
        ['entry_crc32', 'INTEGER'],
        ['compressed_size', 'INTEGER'],
        ['uncompressed_size', 'INTEGER'],
        ['pipeline_version', 'INTEGER NOT NULL DEFAULT 0'],
        ["status", "TEXT NOT NULL DEFAULT 'completed'"],
        ['error_count', 'INTEGER NOT NULL DEFAULT 0'],
        ['last_job_id', 'INTEGER'],
      ] as const;
      for (const [name, definition] of columns) {
        if (!hasColumn(db, 'inpx_inp_cache', name)) {
          db.exec(`ALTER TABLE inpx_inp_cache ADD COLUMN ${name} ${definition}`);
        }
      }
    },
  },

  // ─── v17: INPX record fingerprints ────────────────────────────────────
  // Changed .inp entries can be append-only. Per-record hashes prevent their
  // already imported rows from flowing through metadata merge again.
  {
    version: 17,
    description: 'book_source_inpx: per-record fingerprint for row-level deltas',
    up: (db) => {
      if (!hasColumn(db, 'book_source_inpx', 'record_hash')) {
        db.exec(`ALTER TABLE book_source_inpx ADD COLUMN record_hash TEXT`);
      }
    },
  },

  // ─── v18: schema-aware INPX import and rating provenance ──────────────
  {
    version: 18,
    description: 'INPX structure fingerprint, exact records and rating provenance',
    up: (db) => {
      if (!hasColumn(db, 'inpx_inp_cache', 'structure_hash')) {
        db.exec(`ALTER TABLE inpx_inp_cache ADD COLUMN structure_hash TEXT`);
      }
      if (!hasColumn(db, 'books', 'rating_source_id')) {
        db.exec(`ALTER TABLE books ADD COLUMN rating_source_id INTEGER REFERENCES sources(id)`);
      }
      if (!hasColumn(db, 'books', 'rating_is_manual')) {
        db.exec(`ALTER TABLE books ADD COLUMN rating_is_manual INTEGER NOT NULL DEFAULT 0`);
      }
      if (!hasColumn(db, 'books', 'rating_origin')) {
        db.exec(`ALTER TABLE books ADD COLUMN rating_origin TEXT`);
      }
      if (!hasColumn(db, 'books', 'rating_source_key')) {
        db.exec(`ALTER TABLE books ADD COLUMN rating_source_key TEXT`);
      }
      db.exec(`
        CREATE TABLE IF NOT EXISTS book_source_inpx_records (
          id          INTEGER PRIMARY KEY AUTOINCREMENT,
          book_id     INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          source_id   INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
          lib_id      TEXT NOT NULL,
          folder      TEXT NOT NULL DEFAULT '',
          filename    TEXT NOT NULL,
          extension   TEXT NOT NULL DEFAULT 'fb2',
          inside_no   INTEGER,
          rate        REAL,
          record_hash TEXT,
          UNIQUE(source_id, folder, filename, extension)
        );
        CREATE INDEX IF NOT EXISTS idx_bsir_book ON book_source_inpx_records(book_id);
        CREATE INDEX IF NOT EXISTS idx_bsir_source_lib ON book_source_inpx_records(source_id, lib_id);
        CREATE INDEX IF NOT EXISTS idx_bsir_identity_lookup
          ON book_source_inpx_records(source_id, folder, lib_id);

        CREATE TABLE IF NOT EXISTS inpx_sidecar_shards (
          source_id    INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
          kind         TEXT NOT NULL,
          shard_key    TEXT NOT NULL,
          file_path    TEXT NOT NULL,
          file_size    INTEGER NOT NULL,
          file_mtime   INTEGER NOT NULL,
          pipeline_version INTEGER NOT NULL,
          record_count INTEGER NOT NULL DEFAULT 0,
          imported_at  INTEGER NOT NULL DEFAULT (unixepoch()),
          PRIMARY KEY(source_id, kind, shard_key)
        );
        CREATE TABLE IF NOT EXISTS book_external_ratings (
          source_id    INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
          book_id      INTEGER REFERENCES books(id) ON DELETE CASCADE,
          record_id    INTEGER REFERENCES book_source_inpx_records(id) ON DELETE CASCADE,
          folder       TEXT NOT NULL,
          filename     TEXT NOT NULL,
          rating_sum   REAL NOT NULL,
          rating_count INTEGER NOT NULL,
          rating       REAL NOT NULL,
          PRIMARY KEY(source_id, folder, filename)
        );
        CREATE INDEX IF NOT EXISTS idx_ber_book ON book_external_ratings(book_id, rating_count DESC);
        CREATE INDEX IF NOT EXISTS idx_ber_source_book
          ON book_external_ratings(source_id, book_id, rating_count DESC, filename);
        CREATE TABLE IF NOT EXISTS book_reviews (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          source_id    INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
          book_id      INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          record_id    INTEGER REFERENCES book_source_inpx_records(id) ON DELETE SET NULL,
          shard_key    TEXT NOT NULL,
          entry_name   TEXT NOT NULL,
          reviewer     TEXT,
          review_text  TEXT NOT NULL,
          reviewed_at  TEXT,
          position     INTEGER NOT NULL DEFAULT 0,
          UNIQUE(source_id, shard_key, entry_name, position)
        );
        CREATE INDEX IF NOT EXISTS idx_book_reviews_book ON book_reviews(book_id, reviewed_at DESC);
        CREATE TABLE IF NOT EXISTS inpx_compilations (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          source_id    INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
          output_book_id INTEGER REFERENCES books(id) ON DELETE SET NULL,
          output_record_id INTEGER REFERENCES book_source_inpx_records(id) ON DELETE SET NULL,
          folder       TEXT NOT NULL,
          filename     TEXT NOT NULL,
          covered      INTEGER NOT NULL DEFAULT 0,
          UNIQUE(source_id, folder, filename)
        );
        CREATE TABLE IF NOT EXISTS inpx_compilation_items (
          compilation_id INTEGER NOT NULL REFERENCES inpx_compilations(id) ON DELETE CASCADE,
          position       INTEGER NOT NULL,
          part           INTEGER,
          book_id        INTEGER REFERENCES books(id) ON DELETE SET NULL,
          record_id      INTEGER REFERENCES book_source_inpx_records(id) ON DELETE SET NULL,
          folder         TEXT NOT NULL,
          filename       TEXT NOT NULL,
          PRIMARY KEY(compilation_id, position)
        );
        CREATE TABLE IF NOT EXISTS inpx_author_profiles (
          source_id    INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
          external_hash TEXT NOT NULL,
          author_id    INTEGER REFERENCES enum_authors(id) ON DELETE SET NULL,
          biography_html TEXT NOT NULL,
          shard_key    TEXT NOT NULL,
          PRIMARY KEY(source_id, external_hash)
        );
        CREATE INDEX IF NOT EXISTS idx_iap_author ON inpx_author_profiles(author_id);
        CREATE TABLE IF NOT EXISTS inpx_author_assets (
          source_id    INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
          external_hash TEXT NOT NULL,
          author_id    INTEGER REFERENCES enum_authors(id) ON DELETE SET NULL,
          archive_path TEXT NOT NULL,
          entry_name   TEXT NOT NULL,
          shard_key    TEXT NOT NULL,
          PRIMARY KEY(source_id, archive_path, entry_name)
        );
        CREATE INDEX IF NOT EXISTS idx_iaa_author ON inpx_author_assets(author_id);
      `);
      // The old importer kept the first non-zero INPX rating indefinitely,
      // while the one-row compatibility source link could later be replaced
      // by another alias. Treat those values as legacy imported data so the
      // pipeline-v2 replay can select a concrete source record. Historical
      // manual edits cannot be distinguished before provenance existed.
      db.exec(`
        UPDATE books
        SET rating = NULL
        WHERE rating = 0;
        UPDATE books
        SET rating_source_id = primary_source_id,
            rating_origin = 'inpx-legacy',
            rating_is_manual = 0,
            rating_source_key = NULL
        WHERE rating IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM sources s
            WHERE s.id = books.primary_source_id AND s.type = 'inpx'
          );
        UPDATE books
        SET rating_source_id = primary_source_id,
            rating_origin = 'import'
        WHERE rating IS NOT NULL AND rating_origin IS NULL;
      `);
    },
  },

  // ─── v19: indexes and compilation shape found by the real sidecar audit ──
  {
    version: 19,
    description: 'INPX exact lookup indexes and compilation part field',
    up: (db) => {
      if (!hasColumn(db, 'inpx_compilation_items', 'part')) {
        db.exec(`ALTER TABLE inpx_compilation_items ADD COLUMN part INTEGER`);
      }
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_bsir_identity_lookup
          ON book_source_inpx_records(source_id, folder, lib_id);
        CREATE INDEX IF NOT EXISTS idx_ber_source_book
          ON book_external_ratings(source_id, book_id, rating_count DESC, filename);
      `);
    },
  },

  // ─── v20: optional rating attached to an imported review ─────────────
  {
    version: 20,
    description: 'book_reviews: optional per-review rating',
    up: (db) => {
      if (hasTable(db, 'book_reviews') && !hasColumn(db, 'book_reviews', 'rating')) {
        db.exec(`ALTER TABLE book_reviews ADD COLUMN rating REAL`);
      }
    },
  },

  // ─── v21: library-aware rating sort index ─────────────────────────────
  {
    version: 21,
    description: 'books: library-aware rating sort index',
    up: (db) => {
      // Keep historical migration SQL immutable. v22 replaces this shape with
      // the rating-count-aware definition from the current index catalog.
      db.exec(`CREATE INDEX IF NOT EXISTS idx_books_lib_rating
        ON books(library_id ASC, rating DESC, id DESC) WHERE deleted_at IS NULL`);
      db.exec('ANALYZE idx_books_lib_rating');
    },
  },

  // ─── v22: rating sort considers the number of votes ─────────────────
  {
    version: 22,
    description: 'books: rating count tie-breaker index',
    up: (db) => {
      const ratingIndex = BOOK_LIST_INDEXES.find((index) => index.name === 'idx_books_lib_rating');
      if (!ratingIndex) throw new Error('Missing idx_books_lib_rating definition');
      db.exec('DROP INDEX IF EXISTS idx_books_lib_rating');
      db.exec(ratingIndex.createSql);
      db.exec('ANALYZE idx_books_lib_rating');
    },
  },

  // ─── v23: persistent filesystem work identity ────────────────────────
  // A book card can have several sibling formats.  Preserve a source-scoped
  // directory + filename-stem identity so the importer can attach those files
  // without relying on mutable title/author metadata.
  {
    version: 23,
    description: 'book_source_filesystem_groups: source-scoped filesystem work identity',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS book_source_filesystem_groups (
          source_id           INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
          work_key            TEXT NOT NULL,
          book_id             INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          representative_path TEXT NOT NULL,
          created_at          INTEGER NOT NULL DEFAULT (unixepoch()),
          updated_at          INTEGER NOT NULL DEFAULT (unixepoch()),
          PRIMARY KEY (source_id, work_key)
        )
      `);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_bsfg_book ON book_source_filesystem_groups(book_id)`);
    },
  },

  // ─── v24: per-file metadata observations and provenance ───────────────
  // Keep what an extractor observed separate from the resolved book card.
  // It makes quality fixes and re-extraction auditable instead of repeatedly
  // overwriting a card with whichever sibling format happened to import last.
  {
    version: 24,
    description: 'book_file_metadata: extractor observations and field provenance',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS book_file_metadata (
          source_id        INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
          file_path        TEXT NOT NULL,
          book_id          INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          extractor        TEXT NOT NULL,
          observed_title   TEXT,
          resolved_title   TEXT,
          observed_authors TEXT,
          observed_year    INTEGER,
          technical_date   TEXT,
          observed_isbn    TEXT,
          observed_language TEXT,
          observed_publisher TEXT,
          observed_description TEXT,
          observed_series TEXT,
          observed_pages  INTEGER,
          field_provenance TEXT NOT NULL DEFAULT '{}',
          observed_at      INTEGER NOT NULL DEFAULT (unixepoch()),
          PRIMARY KEY (source_id, file_path)
        )
      `);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_bfm_book ON book_file_metadata(book_id)`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_bfm_isbn ON book_file_metadata(observed_isbn) WHERE observed_isbn IS NOT NULL`);
    },
  },

  // ─── v25: auditable manual merges ─────────────────────────────────────
  // Merges remain an explicit maintenance operation. Persist a compact event
  // with the pre-merge scalar snapshot so operations can be reviewed and a
  // future rollback tool has the original decision context.
  {
    version: 25,
    description: 'book_merge_events: audit trail for explicit book merges',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS book_merge_events (
          id                   INTEGER PRIMARY KEY AUTOINCREMENT,
          kept_book_id         INTEGER NOT NULL REFERENCES books(id),
          merged_book_id       INTEGER NOT NULL,
          reason               TEXT NOT NULL,
          fields_updated       TEXT NOT NULL DEFAULT '[]',
          merged_book_snapshot TEXT NOT NULL DEFAULT '{}',
          files_moved          INTEGER NOT NULL DEFAULT 0,
          created_at           INTEGER NOT NULL DEFAULT (unixepoch())
        )
      `);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_book_merge_events_kept ON book_merge_events(kept_book_id, created_at DESC)`);
    },
  },

  // ─── v26: persistent duplicate-review queue ───────────────────────────
  // Filesystem work-key conflicts are discovered in connected components,
  // not as independent pairs. Store those components with the evidence used
  // to classify them so that a reviewer can safely return later, reject a
  // false positive, or apply a conservative automatic recommendation.
  {
    version: 26,
    description: 'duplicate_review_candidates: auditable queue for book merge conflicts',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS duplicate_review_candidates (
          id                  INTEGER PRIMARY KEY AUTOINCREMENT,
          candidate_key       TEXT NOT NULL UNIQUE,
          kind                TEXT NOT NULL,
          status              TEXT NOT NULL,
          recommended_keep_id INTEGER,
          book_ids            TEXT NOT NULL,
          source_ids          TEXT NOT NULL,
          work_keys           TEXT NOT NULL,
          input_hash          TEXT NOT NULL,
          evidence            TEXT NOT NULL DEFAULT '{}',
          blockers            TEXT NOT NULL DEFAULT '[]',
          confidence          INTEGER NOT NULL DEFAULT 0,
          decision_note       TEXT,
          reviewed_by         INTEGER REFERENCES users(id),
          reviewed_at         INTEGER,
          last_seen_at        INTEGER NOT NULL DEFAULT (unixepoch()),
          created_at          INTEGER NOT NULL DEFAULT (unixepoch()),
          updated_at          INTEGER NOT NULL DEFAULT (unixepoch())
        )
      `);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_drc_status_updated
        ON duplicate_review_candidates(status, updated_at DESC)`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_drc_last_seen
        ON duplicate_review_candidates(last_seen_at DESC)`);
      db.exec(`
        CREATE TABLE IF NOT EXISTS duplicate_review_decisions (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          candidate_id INTEGER NOT NULL REFERENCES duplicate_review_candidates(id) ON DELETE CASCADE,
          action       TEXT NOT NULL,
          keep_book_id INTEGER,
          book_ids     TEXT NOT NULL,
          input_hash   TEXT NOT NULL,
          note         TEXT,
          actor_id     INTEGER REFERENCES users(id),
          created_at   INTEGER NOT NULL DEFAULT (unixepoch())
        )
      `);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_drd_candidate_created
        ON duplicate_review_decisions(candidate_id, created_at DESC)`);
    },
  },

  // ─── v27: durable source-cleanup result for import jobs ────────────────
  // Catalog imports can remove cards whose physical files vanished after the
  // scan. Keep that count beside the raw created count so a completed job
  // reports the durable result instead of an optimistic intermediate value.
  {
    version: 27,
    description: 'import_jobs: count cards removed by source cleanup',
    up: (db) => {
      if (!hasColumn(db, 'import_jobs', 'removed')) {
        db.exec(`ALTER TABLE import_jobs ADD COLUMN removed INTEGER NOT NULL DEFAULT 0`);
      }
    },
  },

  // ─── v28: physical-file identity and multi-record catalog provenance ───
  // catalog.db can contain several records for one actual file, and a local
  // filesystem source can expose the same root.  Preserve every external
  // catalog row while indexing the physical file independently of source id.
  {
    version: 28,
    description: 'physical file identities and multi-record catalog provenance',
    up: (db) => {
      if (hasTable(db, 'book_source_catalog') &&
        primaryKeyColumns(db, 'book_source_catalog').join(',') !== 'source_id,catalog_id') {
        const coverFound = hasColumn(db, 'book_source_catalog', 'cover_found') ? 'cover_found' : 'NULL';
        const coverFilename = hasColumn(db, 'book_source_catalog', 'cover_filename') ? 'cover_filename' : 'NULL';
        db.exec('DROP INDEX IF EXISTS idx_bsc_cover_found');
        db.exec(`
          CREATE TABLE book_source_catalog_v28 (
            book_id        INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
            source_id      INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
            catalog_id     INTEGER NOT NULL,
            match_score    REAL,
            match_method   TEXT,
            cover_found    INTEGER,
            cover_filename TEXT,
            PRIMARY KEY (source_id, catalog_id)
          )
        `);
        db.exec(`
          INSERT OR IGNORE INTO book_source_catalog_v28 (
            book_id, source_id, catalog_id, match_score, match_method, cover_found, cover_filename
          )
          SELECT book_id, source_id, catalog_id, match_score, match_method, ${coverFound}, ${coverFilename}
          FROM book_source_catalog
          ORDER BY book_id
        `);
        db.exec('DROP TABLE book_source_catalog');
        db.exec('ALTER TABLE book_source_catalog_v28 RENAME TO book_source_catalog');
      }
      db.exec(`CREATE INDEX IF NOT EXISTS idx_bsc_book ON book_source_catalog(book_id)`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_bsc_cover_found ON book_source_catalog(book_id, cover_found)`);

      db.exec(`
        CREATE TABLE IF NOT EXISTS book_file_identities (
          source_id         INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
          file_path         TEXT NOT NULL,
          storage_key       TEXT NOT NULL,
          relative_path_key TEXT NOT NULL,
          book_id           INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          created_at        INTEGER NOT NULL DEFAULT (unixepoch()),
          updated_at        INTEGER NOT NULL DEFAULT (unixepoch()),
          PRIMARY KEY (source_id, file_path)
        )
      `);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_bfi_physical_book
        ON book_file_identities(storage_key, relative_path_key, book_id)`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_bfi_book ON book_file_identities(book_id)`);

      const sources = new Map<number, { id: number; type: string; config: Record<string, unknown> }>();
      for (const row of db.prepare(`SELECT id, type, config FROM sources`).all() as Array<{
        id: number; type: string; config: string;
      }>) {
        try {
          sources.set(row.id, { id: row.id, type: row.type, config: JSON.parse(row.config || '{}') });
        } catch {
          // A malformed source configuration cannot yield a safe physical key.
        }
      }
      const upsert = db.prepare(`
        INSERT INTO book_file_identities (
          source_id, file_path, storage_key, relative_path_key, book_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, unixepoch(), unixepoch())
        ON CONFLICT(source_id, file_path) DO UPDATE SET
          storage_key = excluded.storage_key,
          relative_path_key = excluded.relative_path_key,
          book_id = excluded.book_id,
          updated_at = unixepoch()
      `);
      const fileRows = db.prepare(`SELECT source_id, file_path, book_id FROM book_files`).all() as Array<{
        source_id: number; file_path: string; book_id: number;
      }>;
      for (const row of fileRows) {
        const source = sources.get(row.source_id);
        const identity = source && physicalFileIdentityFromVirtualPath(source, row.file_path);
        if (identity) {
          upsert.run(row.source_id, row.file_path, identity.storageKey, identity.relativePathKey, row.book_id);
        }
      }
    },
  },

  // ─── v29: normalized periodical registry and issue identities ───────────
  // Keep issue data outside books: a magazine card can have several files and
  // a bound volume may later be linked to more than one issue.  The registry
  // is seeded conservatively from the verified test14 title clusters.
  {
    version: 29,
    description: 'periodical registry, issue identities and import provenance',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS periodicals (
          id                    INTEGER PRIMARY KEY AUTOINCREMENT,
          code                  TEXT NOT NULL UNIQUE,
          name                  TEXT NOT NULL,
          topic_slug            TEXT NOT NULL DEFAULT 'other',
          min_auto_confidence   INTEGER NOT NULL DEFAULT 90 CHECK(min_auto_confidence BETWEEN 0 AND 100),
          is_active             INTEGER NOT NULL DEFAULT 1,
          created_at            INTEGER NOT NULL DEFAULT (unixepoch()),
          updated_at            INTEGER NOT NULL DEFAULT (unixepoch())
        );
        CREATE TABLE IF NOT EXISTS periodical_aliases (
          id                    INTEGER PRIMARY KEY AUTOINCREMENT,
          periodical_id         INTEGER NOT NULL REFERENCES periodicals(id) ON DELETE CASCADE,
          alias                 TEXT NOT NULL,
          normalized_alias      TEXT NOT NULL,
          edition_key           TEXT NOT NULL DEFAULT '',
          parser_profile        TEXT NOT NULL DEFAULT 'issue',
          is_active             INTEGER NOT NULL DEFAULT 1,
          created_at            INTEGER NOT NULL DEFAULT (unixepoch()),
          updated_at            INTEGER NOT NULL DEFAULT (unixepoch()),
          UNIQUE(periodical_id, normalized_alias, edition_key)
        );
        CREATE INDEX IF NOT EXISTS idx_periodical_alias_lookup
          ON periodical_aliases(normalized_alias, is_active);
        CREATE TABLE IF NOT EXISTS periodical_issues (
          id                    INTEGER PRIMARY KEY AUTOINCREMENT,
          periodical_id         INTEGER NOT NULL REFERENCES periodicals(id) ON DELETE CASCADE,
          edition_key           TEXT NOT NULL DEFAULT '',
          issue_key             TEXT NOT NULL,
          issue_year            INTEGER NOT NULL,
          issue_number          INTEGER,
          issue_label           TEXT,
          created_at            INTEGER NOT NULL DEFAULT (unixepoch()),
          updated_at            INTEGER NOT NULL DEFAULT (unixepoch()),
          UNIQUE(periodical_id, edition_key, issue_key)
        );
        CREATE INDEX IF NOT EXISTS idx_periodical_issues_browse
          ON periodical_issues(periodical_id, edition_key, issue_year DESC, issue_number DESC);
        CREATE TABLE IF NOT EXISTS book_periodical_issues (
          book_id               INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          issue_id              INTEGER NOT NULL REFERENCES periodical_issues(id) ON DELETE CASCADE,
          confidence            INTEGER NOT NULL CHECK(confidence BETWEEN 0 AND 100),
          status                TEXT NOT NULL CHECK(status IN ('auto', 'confirmed', 'review', 'ignored')),
          detection_source      TEXT NOT NULL DEFAULT 'import',
          evidence_json         TEXT NOT NULL DEFAULT '[]',
          parser_version        TEXT NOT NULL,
          created_at            INTEGER NOT NULL DEFAULT (unixepoch()),
          updated_at            INTEGER NOT NULL DEFAULT (unixepoch()),
          PRIMARY KEY(book_id, issue_id)
        );
        CREATE INDEX IF NOT EXISTS idx_bpi_issue_status
          ON book_periodical_issues(issue_id, status, book_id);
        CREATE INDEX IF NOT EXISTS idx_bpi_book
          ON book_periodical_issues(book_id);
      `);
      seedBuiltinPeriodicals(db);
    },
  },

  // ─── v30: one background batch for automatic duplicate reviews ────────
  // The batch owns a worker process and must never run concurrently with a
  // second copy: otherwise the two workers could select the same candidate.
  {
    version: 30,
    description: 'admin_jobs: serialize automatic duplicate-review batches',
    up: (db) => {
      db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_jobs_one_active_duplicate_review_auto
        ON admin_jobs(kind)
        WHERE kind = 'duplicate_review_auto_apply'
          AND status IN ('pending', 'running', 'cancelling')
      `);
    },
  },

  // ─── v31: duplicate-review queue read paths ────────────────────────────
  // These indexes align with the queue sort orders and candidate detail
  // hydration. They prevent temporary sort b-trees and repeated table scans
  // while a large automatic-review job is running.
  {
    version: 31,
    description: 'duplicate-review queue and candidate hydration indexes',
    up: (db) => {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_drc_auto_ready_priority
          ON duplicate_review_candidates(confidence DESC, id ASC)
          WHERE status = 'auto_ready';
        CREATE INDEX IF NOT EXISTS idx_drc_open_priority
          ON duplicate_review_candidates(
            CASE status
              WHEN 'auto_ready' THEN 0
              WHEN 'review' THEN 1
              WHEN 'blocked' THEN 2
              ELSE 3
            END,
            confidence DESC,
            updated_at DESC,
            id DESC
          )
          WHERE status IN ('auto_ready', 'review', 'blocked');
        CREATE INDEX IF NOT EXISTS idx_bf_book_display
          ON book_files(book_id, is_primary DESC, id ASC);
        CREATE INDEX IF NOT EXISTS idx_bfm_book_observed
          ON book_file_metadata(book_id, observed_at DESC, file_path ASC);
        CREATE INDEX IF NOT EXISTS idx_bf_md5_book
          ON book_files(lower(md5), book_id)
          WHERE md5 IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_books_active_isbn
          ON books(isbn, id)
          WHERE deleted_at IS NULL AND isbn IS NOT NULL;
      `);
    },
  },
  {
    version: 32,
    description: 'duplicate-review: high-confidence batch priority index',
    up: (db) => {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_drc_confident_priority
          ON duplicate_review_candidates(
            CASE status WHEN 'auto_ready' THEN 0 WHEN 'review' THEN 1 ELSE 3 END,
            confidence DESC,
            updated_at DESC,
            id DESC
          )
          WHERE status IN ('auto_ready', 'review') AND confidence > 90;
      `);
    },
  },
  {
    version: 33,
    description: 'books: canonical ISBN key for indexed cross-format deduplication',
    up: (db) => {
      if (!hasColumn(db, 'books', 'isbn_key')) {
        db.exec(`ALTER TABLE books ADD COLUMN isbn_key TEXT`);
      }
      // Keep the original verified ISBN for display while indexing an ISBN-13
      // equivalent key, so ISBN-10 and ISBN-13 forms meet in O(log n).
      db.exec(`
        UPDATE books
        SET isbn_key = NORMALIZE_DEDUP_ISBN(isbn)
        WHERE isbn IS NOT NULL
          AND (isbn_key IS NULL OR isbn_key = '')
      `);
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_books_active_isbn_key
          ON books(isbn_key, id)
          WHERE deleted_at IS NULL AND isbn_key IS NOT NULL;
      `);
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
