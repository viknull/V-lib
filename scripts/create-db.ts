/**
 * Create a fresh database with the latest schema.
 *
 * Creates all tables, indexes, FTS5, and seeds default users + libraries.
 * Sets PRAGMA user_version = CURRENT_DB_VERSION so the migration runner
 * knows no migrations are needed on a freshly created database.
 *
 * Run: npx tsx scripts/create-db.ts
 */

import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import { CURRENT_DB_VERSION } from '../src/libs/migrations';
import { BOOK_LIST_INDEXES } from '../src/libs/databaseIndexCatalog';
import { seedBuiltinPeriodicals } from '../src/services/periodicals/periodicalDefinitions';
import { fileURLToPath } from 'url';
import { dirname, join, resolve } from 'path';
import { mkdirSync, existsSync } from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');
const dataDir = resolve(process.env.DATA_DIR || join(rootDir, 'data'));
const dbPath = resolve(process.env.DATABASE_PATH || join(dataDir, 'library.db'));

// ─── Safety check ────────────────────────────────────────────────────────────

if (existsSync(dbPath)) {
  console.error(`Database already exists: ${dbPath}`);
  console.error('Delete it manually or rename it before running this script.');
  process.exit(1);
}

mkdirSync(dirname(dbPath), { recursive: true });
mkdirSync(dataDir, { recursive: true });
mkdirSync(join(dataDir, 'covers'), { recursive: true });

const db = new Database(dbPath);

const sqliteVersion = (db.prepare('SELECT sqlite_version() as v').get() as { v: string }).v;
console.log(`SQLite version: ${sqliteVersion}`);
console.log(`Creating database: ${dbPath}\n`);

db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('cache_size = -64000');
db.pragma('temp_store = MEMORY');
db.pragma('foreign_keys = ON');

// ═══════════════════════════════════════════════════════════════════════════════
//  TABLES
// ═══════════════════════════════════════════════════════════════════════════════

console.log('Creating tables...');

// ─── users ──────────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at    INTEGER DEFAULT (unixepoch())
  )
`);

db.exec(`
  CREATE TABLE user_settings (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER UNIQUE NOT NULL REFERENCES users(id),
    theme        TEXT DEFAULT 'light',
    font_family  TEXT,
    font_size    INTEGER DEFAULT 16,
    line_height  REAL DEFAULT 1.5,
    margin_size  INTEGER DEFAULT 20,
    scroll_mode  INTEGER DEFAULT 0,
    text_align   TEXT DEFAULT 'justify',
    hyphenation  INTEGER DEFAULT 1
  )
`);

db.exec(`
  CREATE TABLE reader_settings (
    user_id          INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    scrolled_mode    INTEGER DEFAULT 0,
    theme            TEXT DEFAULT 'light',
    font_family      TEXT,
    font_size        INTEGER DEFAULT 16,
    line_height      REAL DEFAULT 1.5,
    margin_size      INTEGER DEFAULT 20,
    text_align       TEXT DEFAULT 'justify',
    hyphenation      INTEGER DEFAULT 0,
    background_color TEXT,
    created_at       TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at       TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);

// ─── libraries & categories ─────────────────────────────────────────────────

db.exec(`
  CREATE TABLE libraries (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    slug        TEXT NOT NULL UNIQUE,
    description TEXT,
    icon        TEXT,
    sort_order  INTEGER DEFAULT 0,
    created_at  INTEGER DEFAULT (unixepoch())
  )
`);

db.exec(`
  CREATE TABLE categories (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    library_id  INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
    parent_id   INTEGER REFERENCES categories(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    slug        TEXT NOT NULL,
    description TEXT,
    auto_rule   TEXT,
    sort_order  INTEGER DEFAULT 0,
    created_at  INTEGER DEFAULT (unixepoch()),
    UNIQUE(library_id, slug)
  )
`);

// ─── sources ────────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE sources (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    type           TEXT NOT NULL,
    name           TEXT NOT NULL,
    config         TEXT NOT NULL DEFAULT '{}',
    status         TEXT NOT NULL DEFAULT 'active',
    total_books    INTEGER NOT NULL DEFAULT 0,
    last_sync_at   INTEGER,
    last_error     TEXT,
    created_at     INTEGER NOT NULL DEFAULT (unixepoch())
  )
`);

// ─── enum tables ────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE enum_authors (
    id   INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  )
`);

db.exec(`
  CREATE TABLE enum_genres (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL UNIQUE,
    group_name TEXT,
    parent_id  INTEGER REFERENCES enum_genres(id),
    fb2_code   TEXT UNIQUE,
    sort_order INTEGER DEFAULT 0
  )
`);

db.exec(`
  CREATE TABLE enum_series (
    id   INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  )
`);

db.exec(`
  CREATE TABLE enum_tags (
    id   INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  )
`);

db.exec(`
  CREATE TABLE enum_languages (
    id   INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE
  )
`);

db.exec(`
  CREATE TABLE enum_publishers (
    id   INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  )
`);

db.exec(`
  CREATE TABLE enum_inpx_folders (
    id   INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  )
`);

// ─── books ──────────────────────────────────────────────────────────────────
// A book belongs to exactly one library (library_id).
// series_id is NOT on books — series membership lives in book_series junction.

db.exec(`
  CREATE TABLE books (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    title             TEXT NOT NULL,
    author            TEXT,
    year              INTEGER,
    description       TEXT,
    isbn              TEXT,
    isbn_key          TEXT,
    subjects          TEXT,
    date_added        INTEGER,
    cover_path        TEXT,
    rating            REAL,
    rating_count      INTEGER,
    rating_source_id  INTEGER REFERENCES sources(id),
    rating_is_manual  INTEGER NOT NULL DEFAULT 0,
    rating_origin     TEXT,
    rating_source_key TEXT,
    age_restriction   INTEGER DEFAULT 0,
    language_id       INTEGER REFERENCES enum_languages(id),
    publisher_id      INTEGER REFERENCES enum_publishers(id),
    library_id        INTEGER REFERENCES libraries(id),
    pages             INTEGER,
    data_quality      INTEGER DEFAULT 0,
    primary_source_id INTEGER REFERENCES sources(id),
    created_at        INTEGER DEFAULT (unixepoch()),
    updated_at        INTEGER DEFAULT (unixepoch()),
    deleted_at        INTEGER,
    title_sort        TEXT NOT NULL DEFAULT '',
    author_sort       TEXT NOT NULL DEFAULT ''
  )
`);

// ─── book junction tables ───────────────────────────────────────────────────

db.exec(`
  CREATE TABLE book_authors (
    book_id   INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    author_id INTEGER NOT NULL REFERENCES enum_authors(id),
    position  INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (book_id, author_id)
  )
`);

db.exec(`
  CREATE TABLE book_series (
    book_id      INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    series_id    INTEGER NOT NULL REFERENCES enum_series(id),
    series_index REAL,
    position     INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (book_id, series_id)
  )
`);

db.exec(`
  CREATE TABLE book_genres (
    book_id  INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    genre_id INTEGER NOT NULL REFERENCES enum_genres(id),
    PRIMARY KEY (book_id, genre_id)
  )
`);

db.exec(`
  CREATE TABLE book_tags (
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    tag_id  INTEGER NOT NULL REFERENCES enum_tags(id),
    PRIMARY KEY (book_id, tag_id)
  )
`);

// ─── book_library_memberships ───────────────────────────────────────────────
// Legacy compatibility mirror of books.library_id.
// A book can belong to exactly one library; books.library_id is canonical.

db.exec(`
  CREATE TABLE book_library_memberships (
    book_id    INTEGER PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
    library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
    is_primary INTEGER NOT NULL DEFAULT 1,
    added_at   INTEGER NOT NULL DEFAULT (unixepoch())
  )
`);

// ─── books_to_categories ────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE books_to_categories (
    book_id     INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    PRIMARY KEY (book_id, category_id)
  )
`);

// ─── book_files ─────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE book_files (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id     INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    source_id   INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    format      TEXT NOT NULL,
    file_path   TEXT NOT NULL UNIQUE,
    file_size   INTEGER,
    md5         TEXT,
    file_mtime  INTEGER,
    is_primary  INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL DEFAULT (unixepoch())
  )
`);

// ─── book_source_* (source-specific metadata) ──────────────────────────────

db.exec(`
  CREATE TABLE book_source_inpx (
    book_id    INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    source_id  INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    lib_id     TEXT,
    folder     TEXT,
    filename   TEXT,
    inside_no  INTEGER,
    rate       INTEGER,
    record_hash TEXT,
    PRIMARY KEY (book_id, source_id)
  )
`);

// Exact external INPX identities are intentionally separate from the
// one-row-per-source compatibility summary above. Deduplication may attach
// several LIBID/file aliases to one canonical book.
db.exec(`
  CREATE TABLE book_source_inpx_records (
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
  )
`);

db.exec(`
  CREATE TABLE inpx_sidecar_shards (
    source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    shard_key TEXT NOT NULL,
    file_path TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    file_mtime INTEGER NOT NULL,
    pipeline_version INTEGER NOT NULL,
    record_count INTEGER NOT NULL DEFAULT 0,
    imported_at INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY(source_id, kind, shard_key)
  );
  CREATE TABLE book_external_ratings (
    source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    book_id INTEGER REFERENCES books(id) ON DELETE CASCADE,
    record_id INTEGER REFERENCES book_source_inpx_records(id) ON DELETE CASCADE,
    folder TEXT NOT NULL,
    filename TEXT NOT NULL,
    rating_sum REAL NOT NULL,
    rating_count INTEGER NOT NULL,
    rating REAL NOT NULL,
    PRIMARY KEY(source_id, folder, filename)
  );
  CREATE INDEX idx_ber_book ON book_external_ratings(book_id, rating_count DESC);
  CREATE INDEX idx_ber_source_book
    ON book_external_ratings(source_id, book_id, rating_count DESC, filename);
  CREATE TABLE book_reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    record_id INTEGER REFERENCES book_source_inpx_records(id) ON DELETE SET NULL,
    shard_key TEXT NOT NULL,
    entry_name TEXT NOT NULL,
    reviewer TEXT,
    review_text TEXT NOT NULL,
    reviewed_at TEXT,
    rating REAL,
    position INTEGER NOT NULL DEFAULT 0,
    UNIQUE(source_id, shard_key, entry_name, position)
  );
  CREATE INDEX idx_book_reviews_book ON book_reviews(book_id, reviewed_at DESC);
  CREATE TABLE inpx_compilations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    output_book_id INTEGER REFERENCES books(id) ON DELETE SET NULL,
    output_record_id INTEGER REFERENCES book_source_inpx_records(id) ON DELETE SET NULL,
    folder TEXT NOT NULL,
    filename TEXT NOT NULL,
    covered INTEGER NOT NULL DEFAULT 0,
    UNIQUE(source_id, folder, filename)
  );
  CREATE TABLE inpx_compilation_items (
    compilation_id INTEGER NOT NULL REFERENCES inpx_compilations(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    part INTEGER,
    book_id INTEGER REFERENCES books(id) ON DELETE SET NULL,
    record_id INTEGER REFERENCES book_source_inpx_records(id) ON DELETE SET NULL,
    folder TEXT NOT NULL,
    filename TEXT NOT NULL,
    PRIMARY KEY(compilation_id, position)
  );
  CREATE TABLE inpx_author_profiles (
    source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    external_hash TEXT NOT NULL,
    author_id INTEGER REFERENCES enum_authors(id) ON DELETE SET NULL,
    biography_html TEXT NOT NULL,
    shard_key TEXT NOT NULL,
    PRIMARY KEY(source_id, external_hash)
  );
  CREATE INDEX idx_iap_author ON inpx_author_profiles(author_id);
  CREATE TABLE inpx_author_assets (
    source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    external_hash TEXT NOT NULL,
    author_id INTEGER REFERENCES enum_authors(id) ON DELETE SET NULL,
    archive_path TEXT NOT NULL,
    entry_name TEXT NOT NULL,
    shard_key TEXT NOT NULL,
    PRIMARY KEY(source_id, archive_path, entry_name)
  );
  CREATE INDEX idx_iaa_author ON inpx_author_assets(author_id);
`);

db.exec(`
  CREATE TABLE book_source_flib (
    book_id        INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    source_id      INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    flib_id        INTEGER NOT NULL,
    avg_rate       REAL,
    rate_count     INTEGER,
    has_annotation INTEGER DEFAULT 0,
    PRIMARY KEY (book_id, source_id)
  )
`);

db.exec(`
  CREATE TABLE book_source_libgen (
    book_id     INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    source_id   INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    libgen_id   INTEGER NOT NULL,
    libgen_md5  TEXT,
    topic_id    INTEGER,
    dpi         INTEGER,
    color       INTEGER,
    searchable  INTEGER,
    PRIMARY KEY (book_id, source_id)
  )
`);

db.exec(`
  CREATE TABLE book_source_catalog (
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
db.exec(`CREATE INDEX idx_bsc_book ON book_source_catalog(book_id)`);

db.exec(`
  CREATE TABLE book_source_filesystem (
    book_id        INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    source_id      INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    cover_filename TEXT,
    PRIMARY KEY (book_id, source_id)
  )
`);
db.exec(`CREATE INDEX idx_bsfs_book ON book_source_filesystem(book_id)`);

// Source-scoped identity for sibling formats of one filesystem work. The
// import pipeline stores the relative directory plus filename stem here;
// source_id remains part of the primary key so separate roots never collide.
db.exec(`
  CREATE TABLE book_source_filesystem_groups (
    source_id           INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    work_key            TEXT NOT NULL,
    book_id             INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    representative_path TEXT NOT NULL,
    created_at          INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at          INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY (source_id, work_key)
  )
`);
db.exec(`CREATE INDEX idx_bsfg_book ON book_source_filesystem_groups(book_id)`);

// Exact identity of a file exposed by a local source root.  Several sources
// (for example filesystem and catalog.db) may share a root, so source_id is
// provenance rather than part of the physical identity.
db.exec(`
  CREATE TABLE book_file_identities (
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
db.exec(`CREATE INDEX idx_bfi_physical_book
  ON book_file_identities(storage_key, relative_path_key, book_id)`);
db.exec(`CREATE INDEX idx_bfi_book ON book_file_identities(book_id)`);

// Normalized magazine registry. The book card remains the file/container;
// periodical_issues supplies a stable edition/year/issue identity for routing,
// browsing and exact duplicate detection.
db.exec(`
  CREATE TABLE periodicals (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    code                TEXT NOT NULL UNIQUE,
    name                TEXT NOT NULL,
    topic_slug          TEXT NOT NULL DEFAULT 'other',
    min_auto_confidence INTEGER NOT NULL DEFAULT 90 CHECK(min_auto_confidence BETWEEN 0 AND 100),
    is_active           INTEGER NOT NULL DEFAULT 1,
    created_at          INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at          INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE TABLE periodical_aliases (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    periodical_id       INTEGER NOT NULL REFERENCES periodicals(id) ON DELETE CASCADE,
    alias               TEXT NOT NULL,
    normalized_alias    TEXT NOT NULL,
    edition_key         TEXT NOT NULL DEFAULT '',
    parser_profile      TEXT NOT NULL DEFAULT 'issue',
    is_active           INTEGER NOT NULL DEFAULT 1,
    created_at          INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at          INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE(periodical_id, normalized_alias, edition_key)
  );
  CREATE INDEX idx_periodical_alias_lookup ON periodical_aliases(normalized_alias, is_active);
  CREATE TABLE periodical_issues (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    periodical_id       INTEGER NOT NULL REFERENCES periodicals(id) ON DELETE CASCADE,
    edition_key         TEXT NOT NULL DEFAULT '',
    issue_key           TEXT NOT NULL,
    issue_year          INTEGER NOT NULL,
    issue_number        INTEGER,
    issue_label         TEXT,
    created_at          INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at          INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE(periodical_id, edition_key, issue_key)
  );
  CREATE INDEX idx_periodical_issues_browse
    ON periodical_issues(periodical_id, edition_key, issue_year DESC, issue_number DESC);
  CREATE TABLE book_periodical_issues (
    book_id             INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    issue_id            INTEGER NOT NULL REFERENCES periodical_issues(id) ON DELETE CASCADE,
    confidence          INTEGER NOT NULL CHECK(confidence BETWEEN 0 AND 100),
    status              TEXT NOT NULL CHECK(status IN ('auto', 'confirmed', 'review', 'ignored')),
    detection_source    TEXT NOT NULL DEFAULT 'import',
    evidence_json       TEXT NOT NULL DEFAULT '[]',
    parser_version      TEXT NOT NULL,
    created_at          INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at          INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY(book_id, issue_id)
  );
  CREATE INDEX idx_bpi_issue_status ON book_periodical_issues(issue_id, status, book_id);
  CREATE INDEX idx_bpi_book ON book_periodical_issues(book_id);
`);

// Raw observations from every imported representation, deliberately separate
// from the resolved books row. This lets a later resolver compare EPUB/FB2,
// filename and PDF evidence without losing what each extractor originally saw.
db.exec(`
  CREATE TABLE book_file_metadata (
    source_id          INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    file_path          TEXT NOT NULL,
    book_id            INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    extractor          TEXT NOT NULL,
    observed_title     TEXT,
    resolved_title     TEXT,
    observed_authors   TEXT,
    observed_year      INTEGER,
    technical_date     TEXT,
    observed_isbn      TEXT,
    observed_language  TEXT,
    observed_publisher TEXT,
    observed_description TEXT,
    observed_series    TEXT,
    observed_pages     INTEGER,
    field_provenance   TEXT NOT NULL DEFAULT '{}',
    observed_at        INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY (source_id, file_path)
  )
`);
db.exec(`CREATE INDEX idx_bfm_book ON book_file_metadata(book_id)`);
db.exec(`CREATE INDEX idx_bfm_isbn ON book_file_metadata(observed_isbn) WHERE observed_isbn IS NOT NULL`);
db.exec(`CREATE INDEX idx_bfm_book_observed ON book_file_metadata(book_id, observed_at DESC, file_path ASC)`);

// Audit trail for explicit reconciliation. Automated import never creates
// merge events: a conflict is reviewed first, then a human-triggered merge is
// captured with its original scalar metadata.
db.exec(`
  CREATE TABLE book_merge_events (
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
db.exec(`CREATE INDEX idx_book_merge_events_kept ON book_merge_events(kept_book_id, created_at DESC)`);

// Persistent, auditable manual-review queue for connected duplicate clusters.
// The queue stores a snapshot rather than ephemeral pairwise suggestions, so
// rejected false positives do not come back until their input data changes.
db.exec(`
  CREATE TABLE duplicate_review_candidates (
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
db.exec(`CREATE INDEX idx_drc_status_updated ON duplicate_review_candidates(status, updated_at DESC)`);
db.exec(`CREATE INDEX idx_drc_last_seen ON duplicate_review_candidates(last_seen_at DESC)`);
db.exec(`CREATE INDEX idx_drc_auto_ready_priority
  ON duplicate_review_candidates(confidence DESC, id ASC) WHERE status = 'auto_ready'`);
db.exec(`CREATE INDEX idx_drc_open_priority
  ON duplicate_review_candidates(
    CASE status WHEN 'auto_ready' THEN 0 WHEN 'review' THEN 1 WHEN 'blocked' THEN 2 ELSE 3 END,
    confidence DESC, updated_at DESC, id DESC
  ) WHERE status IN ('auto_ready', 'review', 'blocked')`);
db.exec(`CREATE INDEX idx_drc_confident_priority
  ON duplicate_review_candidates(
    CASE status WHEN 'auto_ready' THEN 0 WHEN 'review' THEN 1 ELSE 3 END,
    confidence DESC, updated_at DESC, id DESC
  ) WHERE status IN ('auto_ready', 'review') AND confidence > 90`);
db.exec(`
  CREATE TABLE duplicate_review_decisions (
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
db.exec(`CREATE INDEX idx_drd_candidate_created ON duplicate_review_decisions(candidate_id, created_at DESC)`);

// ─── import_jobs ────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE import_jobs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id       INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    status          TEXT NOT NULL DEFAULT 'pending',
    total_items     INTEGER NOT NULL DEFAULT 0,
    processed_items INTEGER NOT NULL DEFAULT 0,
    added           INTEGER NOT NULL DEFAULT 0,
    removed         INTEGER NOT NULL DEFAULT 0,
    updated         INTEGER NOT NULL DEFAULT 0,
    duplicates      INTEGER NOT NULL DEFAULT 0,
    errors          INTEGER NOT NULL DEFAULT 0,
    error_log       TEXT,
    started_at      INTEGER,
    completed_at    INTEGER,
    created_at      INTEGER NOT NULL DEFAULT (unixepoch()),
    current_stage   TEXT
  )
`);

// ─── background_locks ─────────────────────────────────────────────────────
// A single global lease protects SQLite-wide maintenance work such as bulk
// imports, which temporarily drop read indexes.

db.exec(`
  CREATE TABLE background_locks (
    resource     TEXT PRIMARY KEY,
    owner        TEXT NOT NULL,
    acquired_at  INTEGER NOT NULL,
    heartbeat_at INTEGER NOT NULL,
    expires_at   INTEGER NOT NULL
  )
`);

// ─── admin_jobs ─────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE admin_jobs (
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

// ─── inpx_inp_cache ─────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE inpx_inp_cache (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id        INTEGER NOT NULL,
    inp_filename     TEXT NOT NULL,
    content_hash     TEXT NOT NULL,
    book_count       INTEGER DEFAULT 0,
    entry_path       TEXT,
    entry_crc32      INTEGER,
    compressed_size  INTEGER,
    uncompressed_size INTEGER,
    pipeline_version INTEGER NOT NULL DEFAULT 0,
    structure_hash   TEXT,
    status           TEXT NOT NULL DEFAULT 'completed',
    error_count      INTEGER NOT NULL DEFAULT 0,
    last_job_id      INTEGER,
    last_imported_at TEXT,
    UNIQUE(source_id, inp_filename),
    FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
  )
`);

// ─── library_filter_cache ────────────────────────────────────────────────────
// Pre-computed filter metadata per library (avoids 4-5s COUNT DISTINCT scans)

db.exec(`
  CREATE TABLE library_filter_cache (
    library_id        INTEGER PRIMARY KEY,
    genres_json       TEXT NOT NULL DEFAULT '[]',
    genre_groups_json TEXT,
    author_count      INTEGER NOT NULL DEFAULT 0,
    series_count      INTEGER NOT NULL DEFAULT 0,
    tag_count         INTEGER NOT NULL DEFAULT 0,
    book_count        INTEGER NOT NULL DEFAULT 0,
    computed_at       INTEGER NOT NULL DEFAULT 0
  )
`);

// ─── book_sections ──────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE book_sections (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id       INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    section_index INTEGER NOT NULL,
    title         TEXT NOT NULL,
    href          TEXT NOT NULL,
    cfi           TEXT,
    size          INTEGER,
    is_linear     INTEGER DEFAULT 1,
    level         INTEGER DEFAULT 0,
    content_hash  TEXT,
    created_at    INTEGER DEFAULT (unixepoch()),
    UNIQUE(book_id, section_index)
  )
`);

// ─── reading_progress ───────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE reading_progress (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER NOT NULL REFERENCES users(id),
    book_id         INTEGER NOT NULL REFERENCES books(id),
    location_cfi    TEXT,
    section_id      INTEGER,
    section_index   INTEGER,
    section_href    TEXT,
    fraction        REAL,
    scroll_position INTEGER DEFAULT 0,
    started_at      INTEGER,
    last_read_at    INTEGER DEFAULT (unixepoch()),
    finished_at     INTEGER,
    is_completed    INTEGER DEFAULT 0,
    UNIQUE(user_id, book_id)
  )
`);

// ─── bookmarks ──────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE bookmarks (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL REFERENCES users(id),
    book_id      INTEGER NOT NULL REFERENCES books(id),
    label        TEXT,
    location_cfi TEXT NOT NULL,
    section_id   INTEGER,
    created_at   INTEGER DEFAULT (unixepoch())
  )
`);

// ─── annotations ────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE annotations (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL REFERENCES users(id),
    book_id      INTEGER NOT NULL REFERENCES books(id),
    type         TEXT NOT NULL,
    location_cfi TEXT NOT NULL,
    section_id   INTEGER,
    text         TEXT,
    note         TEXT,
    style        TEXT,
    color        TEXT,
    created_at   INTEGER DEFAULT (unixepoch()),
    updated_at   INTEGER DEFAULT (unixepoch()),
    deleted_at   INTEGER
  )
`);

// ─── user_reading_list ──────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE user_reading_list (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    book_id    INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    status     TEXT NOT NULL DEFAULT 'want_to_read',
    created_at INTEGER DEFAULT (unixepoch()),
    updated_at INTEGER DEFAULT (unixepoch()),
    UNIQUE(user_id, book_id)
  )
`);

// ─── book_materials ─────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE book_materials (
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

// ─── FTS5 ───────────────────────────────────────────────────────────────────

db.exec(`
  CREATE VIRTUAL TABLE books_fts USING fts5(
    title,
    author_text,
    series_text,
    tokenize='unicode61 remove_diacritics 2'
  )
`);

// ═══════════════════════════════════════════════════════════════════════════════
//  INDEXES
// ═══════════════════════════════════════════════════════════════════════════════

console.log('Creating indexes...');

// sources
db.exec(`CREATE INDEX idx_sources_type ON sources(type)`);
db.exec(`CREATE INDEX idx_sources_status ON sources(status)`);
db.exec(`CREATE INDEX idx_background_locks_expires ON background_locks(expires_at)`);
db.exec(`
  CREATE UNIQUE INDEX idx_admin_jobs_one_active_inpx_export ON admin_jobs(kind)
  WHERE kind = 'inpx_export' AND status IN ('pending', 'running', 'cancelling')
`);
db.exec(`
  CREATE UNIQUE INDEX idx_admin_jobs_one_active_duplicate_review_auto ON admin_jobs(kind)
  WHERE kind = 'duplicate_review_auto_apply' AND status IN ('pending', 'running', 'cancelling')
`);

// book_library_memberships
db.exec(`CREATE INDEX idx_blm_library ON book_library_memberships(library_id, book_id)`);
db.exec(`CREATE INDEX idx_blm_book    ON book_library_memberships(book_id)`);

// book_series
db.exec(`CREATE INDEX idx_book_series_series ON book_series(series_id, series_index)`);
db.exec(`CREATE INDEX idx_book_series_book   ON book_series(book_id)`);

// books — FK
db.exec(`CREATE INDEX idx_books_language_id ON books(language_id)`);
db.exec(`CREATE INDEX idx_books_publisher_id ON books(publisher_id)`);
db.exec(`CREATE INDEX idx_books_primary_source ON books(primary_source_id)`);

// books — query
db.exec(`CREATE INDEX idx_books_isbn ON books(isbn) WHERE isbn IS NOT NULL`);
db.exec(`CREATE INDEX idx_books_active_isbn ON books(isbn, id) WHERE deleted_at IS NULL AND isbn IS NOT NULL`);
db.exec(`CREATE INDEX idx_books_active_isbn_key ON books(isbn_key, id) WHERE deleted_at IS NULL AND isbn_key IS NOT NULL`);
db.exec(`CREATE INDEX idx_books_data_quality ON books(data_quality)`);
for (const index of BOOK_LIST_INDEXES) db.exec(index.createSql);

// book_files
db.exec(`CREATE INDEX idx_bf_book ON book_files(book_id)`);
db.exec(`CREATE INDEX idx_bf_md5 ON book_files(md5) WHERE md5 IS NOT NULL`);
db.exec(`CREATE INDEX idx_bf_md5_book ON book_files(lower(md5), book_id) WHERE md5 IS NOT NULL`);
db.exec(`CREATE INDEX idx_bf_book_display ON book_files(book_id, is_primary DESC, id ASC)`);
db.exec(`CREATE INDEX idx_bf_source ON book_files(source_id)`);
db.exec(`CREATE INDEX idx_bf_path ON book_files(file_path)`);

// book_source_*
db.exec(`CREATE INDEX idx_bsf_flib_id ON book_source_flib(flib_id)`);
db.exec(`CREATE INDEX idx_bsl_libgen_id ON book_source_libgen(libgen_id)`);
db.exec(`CREATE INDEX idx_bsl_md5 ON book_source_libgen(libgen_md5) WHERE libgen_md5 IS NOT NULL`);
db.exec(`CREATE INDEX idx_bsi_identity_lookup ON book_source_inpx(source_id, IFNULL(folder, ''), lib_id)`);
db.exec(`CREATE INDEX idx_bsir_book ON book_source_inpx_records(book_id)`);
db.exec(`CREATE INDEX idx_bsir_source_lib ON book_source_inpx_records(source_id, lib_id)`);
db.exec(`CREATE INDEX idx_bsir_identity_lookup ON book_source_inpx_records(source_id, folder, lib_id)`);
db.exec(`CREATE INDEX idx_bsc_cover_found ON book_source_catalog(book_id, cover_found)`);

// enum_genres hierarchy
db.exec(`CREATE INDEX idx_genres_parent  ON enum_genres(parent_id) WHERE parent_id IS NOT NULL`);
db.exec(`CREATE INDEX idx_genres_fb2code ON enum_genres(fb2_code)  WHERE fb2_code IS NOT NULL`);
db.exec(`CREATE INDEX idx_inpx_folders_name ON enum_inpx_folders(name)`);

// junction tables
db.exec(`CREATE INDEX idx_book_authors_author ON book_authors(author_id)`);
db.exec(`CREATE INDEX idx_book_genres_genre ON book_genres(genre_id)`);
db.exec(`CREATE INDEX idx_book_tags_tag ON book_tags(tag_id)`);

// categories
db.exec(`CREATE INDEX idx_categories_library ON categories(library_id, parent_id)`);
db.exec(`CREATE INDEX idx_books_to_cats ON books_to_categories(category_id)`);
db.exec(`CREATE INDEX idx_books_to_cats_book ON books_to_categories(book_id)`);

// import_jobs
db.exec(`CREATE INDEX idx_ij_source ON import_jobs(source_id, status)`);

// admin_jobs
db.exec(`CREATE INDEX idx_admin_jobs_kind_status ON admin_jobs(kind, status, created_at DESC)`);

// inpx_inp_cache
db.exec(`CREATE INDEX idx_inpx_inp_cache_source_id ON inpx_inp_cache(source_id)`);

// book_sections
db.exec(`CREATE INDEX idx_sections_book ON book_sections(book_id, section_index)`);

// reading/annotations/reading_list
db.exec(`CREATE INDEX idx_progress_user_book ON reading_progress(user_id, book_id)`);
db.exec(`CREATE INDEX idx_annotations_user_book ON annotations(user_id, book_id, deleted_at)`);
db.exec(`CREATE INDEX idx_reading_list_user ON user_reading_list(user_id, status)`);

// book_materials
db.exec(`CREATE INDEX idx_book_materials_book ON book_materials(book_id)`);
db.exec(`CREATE INDEX idx_book_materials_progress ON book_materials(book_id, progress_percent)`);

// ═══════════════════════════════════════════════════════════════════════════════
//  SEED DATA
// ═══════════════════════════════════════════════════════════════════════════════

console.log('\nSeeding data...');

// ─── Users ──────────────────────────────────────────────────────────────────

const defaultUsers = [
  { username: 'admin', password: 'admin' },
  { username: 'user1', password: 'user1' },
  { username: 'user2', password: 'user2' },
];

const insertUser = db.prepare(`INSERT INTO users (username, password_hash) VALUES (?, ?)`);
const insertSettings = db.prepare(`INSERT INTO user_settings (user_id, theme, font_size, line_height) VALUES (?, 'light', 16, 1.5)`);
const insertReaderSettings = db.prepare(`
  INSERT INTO reader_settings (user_id, scrolled_mode, theme, font_size, line_height, margin_size, text_align, hyphenation)
  VALUES (?, 0, 'light', 16, 1.5, 20, 'justify', 1)
`);

for (const u of defaultUsers) {
  const hash = bcrypt.hashSync(u.password, 10);
  const result = insertUser.run(u.username, hash);
  const userId = result.lastInsertRowid as number;
  insertSettings.run(userId);
  insertReaderSettings.run(userId);
  console.log(`  User: ${u.username} (id=${result.lastInsertRowid})`);
}

// ─── Libraries with categories ──────────────────────────────────────────────

interface LibDef {
  slug: string;
  name: string;
  icon: string;
  sortOrder: number;
  categories: { name: string; slug: string; description: string }[];
}

const LIBRARIES: LibDef[] = [
  {
    slug: 'programming', name: 'Программирование', icon: '💻', sortOrder: 0,
    categories: [
      { name: 'Языки программирования', slug: 'languages', description: 'Python, Java, C/C++, JavaScript, Go, Rust, C#' },
      { name: 'Web-разработка', slug: 'web', description: 'Frontend, Backend, REST, API' },
      { name: 'Мобильная разработка', slug: 'mobile', description: 'Android, iOS, Flutter, React Native' },
      { name: 'Базы данных', slug: 'databases', description: 'SQL, NoSQL, PostgreSQL, MongoDB' },
      { name: 'DevOps и инструменты', slug: 'devops', description: 'Docker, Kubernetes, CI/CD, Agile' },
      { name: 'Разработка игр', slug: 'gamedev', description: 'Unity, Unreal, геймдизайн' },
      { name: 'Алгоритмы и структуры данных', slug: 'algorithms', description: 'Классические алгоритмы, олимпиадное' },
      { name: 'Архитектура ПО', slug: 'architecture', description: 'Паттерны, микросервисы, DDD' },
      { name: 'Тестирование и QA', slug: 'testing', description: 'Автотесты, TDD, качество кода' },
      { name: 'Искусственный интеллект', slug: 'ai', description: 'ML, Deep Learning, NLP, Computer Vision' },
      { name: 'Графика и дизайн', slug: 'graphics', description: '2D/3D, веб-дизайн, мультимедиа' },
    ],
  },
  {
    slug: 'infra', name: 'Железо и сети', icon: '🖧', sortOrder: 1,
    categories: [
      { name: 'Операционные системы', slug: 'os', description: 'Linux, Windows Server, Unix' },
      { name: 'Сети и протоколы', slug: 'networks', description: 'TCP/IP, маршрутизация, Cisco' },
      { name: 'Информационная безопасность', slug: 'security', description: 'Криптография, пентест, защита' },
      { name: 'Электроника и микроконтроллеры', slug: 'electronics', description: 'Arduino, STM32, FPGA, схемотехника' },
      { name: 'Радиотехника и связь', slug: 'radio', description: 'Антенны, SDR, телекоммуникации' },
      { name: 'Робототехника и автоматика', slug: 'robotics', description: 'Датчики, приводы, SCADA' },
    ],
  },
  {
    slug: 'engineering', name: 'Инженерия и техника', icon: '⚙️', sortOrder: 2,
    categories: [
      { name: 'Машиностроение', slug: 'mechanical', description: 'Конструирование, CAD/CAM, ДВС' },
      { name: 'Строительство', slug: 'construction', description: 'Архитектура, конструкции' },
      { name: 'Энергетика', slug: 'energy', description: 'Электростанции, термодинамика, ТЭС' },
      { name: 'Транспорт', slug: 'transport', description: 'Авиация, автомобили, ж/д' },
      { name: 'Метрология и стандарты', slug: 'metrology', description: 'ГОСТы, измерения' },
    ],
  },
  {
    slug: 'science', name: 'Наука', icon: '🔬', sortOrder: 3,
    categories: [
      { name: 'Математика', slug: 'math', description: 'Анализ, алгебра, геометрия, дискретная' },
      { name: 'Физика', slug: 'physics', description: 'Механика, электродинамика, квантовая' },
      { name: 'Химия', slug: 'chemistry', description: 'Общая, органическая, аналитическая' },
      { name: 'Биология', slug: 'biology', description: 'Генетика, экология, молекулярная' },
      { name: 'Астрономия и космос', slug: 'astronomy', description: 'Астрофизика, космонавтика' },
      { name: 'Науки о Земле', slug: 'earth', description: 'Геология, география, геофизика' },
      { name: 'Информатика', slug: 'cs', description: 'Теория информации, формальные языки' },
      { name: 'Научно-популярное', slug: 'popular', description: 'Популяризация науки' },
    ],
  },
  {
    slug: 'humanities', name: 'Гуманитарные науки', icon: '📜', sortOrder: 4,
    categories: [
      { name: 'История', slug: 'history', description: 'Всемирная, военная, история науки' },
      { name: 'Философия', slug: 'philosophy', description: 'Классическая, современная' },
      { name: 'Психология', slug: 'psychology', description: 'Когнитивная, социальная, психотерапия' },
      { name: 'Языкознание', slug: 'linguistics', description: 'Лингвистика, изучение языков' },
      { name: 'Право', slug: 'law', description: 'Юридическая литература' },
      { name: 'Образование и педагогика', slug: 'education', description: 'Методики, дидактика' },
    ],
  },
  {
    slug: 'business', name: 'Бизнес', icon: '💼', sortOrder: 5,
    categories: [
      { name: 'Менеджмент', slug: 'management', description: 'Управление проектами, Agile, лидерство' },
      { name: 'Маркетинг', slug: 'marketing', description: 'Продвижение, аналитика, SMM' },
      { name: 'Финансы и экономика', slug: 'finance', description: 'Инвестиции, бухгалтерия, трейдинг' },
      { name: 'Карьера и soft skills', slug: 'career', description: 'Собеседования, коммуникации' },
      { name: 'Предпринимательство', slug: 'startup', description: 'Стартапы, бизнес-модели' },
    ],
  },
  {
    slug: 'fiction', name: 'Художественная литература', icon: '📖', sortOrder: 6,
    categories: [
      { name: 'Научная фантастика', slug: 'sci-fi', description: 'Hard SF, космоопера, киберпанк' },
      { name: 'Фэнтези', slug: 'fantasy', description: 'Классическое, городское, LitRPG' },
      { name: 'Детективы и триллеры', slug: 'detective', description: 'Криминал, политический триллер' },
      { name: 'Классическая проза', slug: 'classic', description: 'Русская и зарубежная классика' },
      { name: 'Современная проза', slug: 'modern', description: 'Современные романы' },
      { name: 'Биографии и мемуары', slug: 'biography', description: 'Автобиографии, документальная проза' },
    ],
  },
  {
    slug: 'children', name: 'Детская литература', icon: '🧒', sortOrder: 7,
    categories: [
      { name: 'Детская проза', slug: 'prose', description: 'Детские повести и рассказы' },
      { name: 'Сказки', slug: 'tales', description: 'Народные и авторские сказки' },
      { name: 'Детские приключения', slug: 'adventures', description: 'Приключенческие книги для детей' },
      { name: 'Детская фантастика', slug: 'sci-fi', description: 'Фантастика и фэнтези для детей' },
      { name: 'Детские детективы', slug: 'detective', description: 'Детективы для детей' },
      { name: 'Детская поэзия', slug: 'poetry', description: 'Стихи для детей' },
      { name: 'Детская образовательная', slug: 'education', description: 'Познавательная литература для детей' },
      { name: 'Подростковая литература', slug: 'ya', description: 'Young adult, книги для подростков' },
    ],
  },
  {
    slug: 'periodicals', name: 'Журналы и периодика', icon: '📰', sortOrder: 8,
    categories: [
      { name: 'Наука и образование', slug: 'science-edu', description: 'Квант, Наука и жизнь, Успехи физических наук' },
      { name: 'Компьютеры и технологии', slug: 'computers', description: 'Хакер, Upgrade, Компьютерра, ][akep' },
      { name: 'Электроника и радио', slug: 'electronics', description: 'Радио, Схемотехника, Электроника' },
      { name: 'Техника и инженерия', slug: 'engineering', description: 'Техника молодёжи, Юный техник, Моделист-конструктор' },
      { name: 'Научно-популярное', slug: 'popular-science', description: 'Вокруг света, National Geographic, Scientific American' },
      { name: 'Прочая периодика', slug: 'other', description: 'Газеты, сборники, прочие журналы' },
    ],
  },
  {
    slug: 'misc', name: 'Разное', icon: '📦', sortOrder: 9,
    categories: [
      { name: 'Справочники', slug: 'reference', description: 'Энциклопедии, словари' },
      { name: 'Домоводство и хобби', slug: 'hobby', description: 'Кулинария, рукоделие, спорт' },
      { name: 'Религия и эзотерика', slug: 'religion', description: 'Религиоведение, духовные практики' },
    ],
  },
];

const insertLib = db.prepare(`
  INSERT INTO libraries (name, slug, description, icon, sort_order)
  VALUES (?, ?, ?, ?, ?)
`);

const insertCat = db.prepare(`
  INSERT INTO categories (library_id, parent_id, name, slug, description, sort_order)
  VALUES (?, ?, ?, ?, ?, ?)
`);

db.transaction(() => {
  for (const lib of LIBRARIES) {
    const libResult = insertLib.run(lib.name, lib.slug, lib.name, lib.icon, lib.sortOrder);
    const libId = libResult.lastInsertRowid as number;
    console.log(`  ${lib.icon} ${lib.name} (id=${libId})`);

    // Root category
    const rootResult = insertCat.run(libId, null, lib.name, lib.slug, lib.name, 0);
    const rootCatId = rootResult.lastInsertRowid as number;

    // Subcategories
    for (let i = 0; i < lib.categories.length; i++) {
      const cat = lib.categories[i];
      insertCat.run(libId, rootCatId, cat.name, cat.slug, cat.description, i + 1);
    }
  }
})();

seedBuiltinPeriodicals(db);

// ─── Genre hierarchy seed ────────────────────────────────────────────────────
// Pre-seeds parent genre groups and maps all known FB2 codes.
// Genres created during import (that match these) will get parent_id + fb2_code
// automatically via the EnumCache upsert logic.

console.log('\nSeeding genre hierarchy...');

import { INPX_GENRE_HIERARCHY, FB2_GENRE_MAP } from '../src/services/inpx/genreMap';

const insertParentGenre = db.prepare(`
  INSERT OR IGNORE INTO enum_genres (name, group_name, sort_order)
  VALUES (?, ?, ?)
`);
const getGenreId = db.prepare(`SELECT id FROM enum_genres WHERE name = ?`);
const insertChildGenre = db.prepare(`
  INSERT INTO enum_genres (name, group_name, fb2_code, parent_id, sort_order)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(name) DO UPDATE SET
    group_name = COALESCE(excluded.group_name, group_name),
    fb2_code   = COALESCE(fb2_code, excluded.fb2_code),
    parent_id  = COALESCE(parent_id, excluded.parent_id),
    sort_order = COALESCE(NULLIF(sort_order, 0), excluded.sort_order)
`);
const updateFb2Code = db.prepare(`
  INSERT INTO enum_genres (name, fb2_code, sort_order)
  VALUES (?, ?, ?)
  ON CONFLICT(name) DO UPDATE SET fb2_code = COALESCE(fb2_code, excluded.fb2_code)
`);

db.transaction(() => {
  // Step 1: insert parent groups (no fb2_code — they're aggregates)
  for (let i = 0; i < INPX_GENRE_HIERARCHY.length; i++) {
    insertParentGenre.run(INPX_GENRE_HIERARCHY[i].group, null, i);
  }

  // Step 2: insert/update child genres with parent_id + fb2_code
  // Multiple FB2 codes can map to the same display name — we pick the first code
  // that maps to each display name as its canonical fb2_code.
  const canonicalFb2: Map<string, string> = new Map(); // displayName → first fb2Code
  for (const [code, displayName] of Object.entries(FB2_GENRE_MAP)) {
    if (!canonicalFb2.has(displayName)) canonicalFb2.set(displayName, code);
  }

  for (let gi = 0; gi < INPX_GENRE_HIERARCHY.length; gi++) {
    const { group, genres } = INPX_GENRE_HIERARCHY[gi];
    const parentRow = getGenreId.get(group) as { id: number } | undefined;
    const parentId = parentRow?.id ?? null;

    for (let ci = 0; ci < genres.length; ci++) {
      const displayName = genres[ci];
      const fb2Code = canonicalFb2.get(displayName) ?? null;
      insertChildGenre.run(displayName, group, fb2Code, parentId, ci + 1);
    }
  }

  // Step 3: ensure all FB2 codes in the map have a genre row with fb2_code set
  // (covers aliases and codes with no matching hierarchy entry)
  for (const [code, displayName] of Object.entries(FB2_GENRE_MAP)) {
    updateFb2Code.run(displayName, code, 0);
  }
})();

const genreCount = (db.prepare(`SELECT COUNT(*) as c FROM enum_genres`).get() as { c: number }).c;
console.log(`  ✓ ${genreCount} genre rows seeded (${INPX_GENRE_HIERARCHY.length} parent groups)`);

// ═══════════════════════════════════════════════════════════════════════════════
//  DONE
// ═══════════════════════════════════════════════════════════════════════════════

db.exec('ANALYZE');
db.pragma(`user_version = ${CURRENT_DB_VERSION}`);

const stats = {
  libraries: (db.prepare(`SELECT COUNT(*) as c FROM libraries`).get() as { c: number }).c,
  categories: (db.prepare(`SELECT COUNT(*) as c FROM categories`).get() as { c: number }).c,
  users: (db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number }).c,
};

console.log('\n' + '='.repeat(50));
console.log('Database created successfully!');
console.log('='.repeat(50));
console.log(`  Libraries:   ${stats.libraries}`);
console.log(`  Categories:  ${stats.categories}`);
console.log(`  Users:       ${stats.users}`);
console.log(`  Database:    ${dbPath}`);
console.log(`  Schema v:    ${CURRENT_DB_VERSION}`);
console.log('\nDefault users: admin/admin, user1/user1, user2/user2');

db.close();
