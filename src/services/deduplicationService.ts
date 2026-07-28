import { getDb, naturalSortKey } from '@/libs/database';
import { bookFileService } from './bookFileService';
import { isSafeTitleForDedup, titleQuality } from './extractors/filenameParser';
import { assignBookLibrary, mirrorBookLibraryMembership } from './books/bookLibraryAssignment';
import { upsertBookFtsIdentity } from './books/bookFtsIdentity';
import { isRealCoverPath, recalculateStoredBookDataQuality } from './metadata/metadataQuality';
import {
  cleanBookDescription,
  canonicalIsbnKey,
  normalizeBookRating,
  normalizeIsbn,
  normalizePageCount,
  normalizePublicationYear,
} from './metadata/metadataNormalizer';

// ─── Text normalization ─────────────────────────────────────────────────────

/** Normalize title for fuzzy matching */
function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[«»""„''‚]/g, '')
    .replace(/[\-–—]/g, ' ')
    .replace(/[.,;:!?()[\]{}<>@#$%^&*+=~/\\|`'"]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Normalize author name for matching */
function normalizeAuthor(name: string): string {
  return name
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[.,;:!?()[\]{}<>@#$%^&*+=~/\\|`'"«»""]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Jaccard similarity for two sets of strings */
function jaccardSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  if (a.length === 0 || b.length === 0) return 0;

  const setA = new Set(a.map(normalizeAuthor));
  const setB = new Set(b.map(normalizeAuthor));

  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }

  return intersection / (setA.size + setB.size - intersection);
}

// ─── Duplicate detection result ─────────────────────────────────────────────

export interface DuplicateCandidate {
  bookId: number;
  title: string;
  author: string | null;
  year: number | null;
  score: number;
  method: 'md5' | 'isbn' | 'exact_title_author' | 'fuzzy';
}

export interface MergeResult {
  keptBookId: number;
  mergedBookId: number;
  fieldsUpdated: string[];
  filesMoved: number;
}

interface BookRelationTable {
  table: string;
  columns: string[];
}

const MERGE_INSERT_IGNORE_TABLES: BookRelationTable[] = [
  {
    table: 'book_source_inpx',
    columns: ['source_id', 'lib_id', 'folder', 'filename', 'inside_no', 'rate'],
  },
  {
    table: 'book_source_flib',
    columns: ['source_id', 'flib_id', 'avg_rate', 'rate_count', 'has_annotation'],
  },
  {
    table: 'book_source_libgen',
    columns: ['source_id', 'libgen_id', 'libgen_md5', 'topic_id', 'dpi', 'color', 'searchable'],
  },
  {
    table: 'book_source_catalog',
    columns: ['source_id', 'catalog_id', 'match_score', 'match_method', 'cover_found', 'cover_filename'],
  },
  {
    table: 'book_source_filesystem',
    columns: ['source_id', 'cover_filename'],
  },
  {
    table: 'book_authors',
    columns: ['author_id', 'position'],
  },
  {
    table: 'book_genres',
    columns: ['genre_id'],
  },
  {
    table: 'book_tags',
    columns: ['tag_id'],
  },
  {
    table: 'book_series',
    columns: ['series_id', 'series_index', 'position'],
  },
  {
    table: 'books_to_categories',
    columns: ['category_id'],
  },
  {
    table: 'book_periodical_issues',
    columns: [
      'issue_id', 'confidence', 'status', 'detection_source',
      'evidence_json', 'parser_version', 'created_at', 'updated_at',
    ],
  },
];

const MERGE_UPDATE_BOOK_ID_TABLES = [
  'bookmarks', 'annotations', 'book_materials',
  'book_source_inpx_records', 'book_external_ratings', 'book_reviews',
  'book_file_metadata', 'book_file_identities',
];

// Schema is fixed for the lifetime of a database connection. Re-reading
// PRAGMA table_info for every child card in a duplicate cluster turns a merge
// into dozens of avoidable SQL statements.
const tableColumnsCache = new WeakMap<object, Map<string, Set<string>>>();

function tableColumns(db: any, table: string): Set<string> {
  if (typeof db !== 'object' || db == null) {
    return new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[])
      .map((column) => column.name));
  }
  let cache = tableColumnsCache.get(db);
  if (!cache) {
    cache = new Map();
    tableColumnsCache.set(db, cache);
  }
  const cached = cache.get(table);
  if (cached) return cached;
  const columns = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[])
    .map((column) => column.name));
  cache.set(table, columns);
  return columns;
}

function mergeBookRows(db: any, spec: BookRelationTable, keepId: number, mergeId: number): void {
  const columns = tableColumns(db, spec.table);
  if (!columns.has('book_id')) return;

  const copiedColumns = spec.columns.filter((column) => columns.has(column));
  if (copiedColumns.length === 0) return;

  const insertColumns = ['book_id', ...copiedColumns].join(', ');
  const selectColumns = ['?', ...copiedColumns].join(', ');

  db.prepare(`
    INSERT OR IGNORE INTO ${spec.table} (${insertColumns})
    SELECT ${selectColumns} FROM ${spec.table} WHERE book_id = ?
  `).run(keepId, mergeId);
  db.prepare(`DELETE FROM ${spec.table} WHERE book_id = ?`).run(mergeId);
}

function updateBookIdRows(db: any, table: string, keepId: number, mergeId: number): void {
  if (!tableColumns(db, table).has('book_id')) return;
  db.prepare(`UPDATE ${table} SET book_id = ? WHERE book_id = ?`).run(keepId, mergeId);
}

function moveFilesystemWorkGroups(db: any, keepId: number, mergeId: number): void {
  const columns = tableColumns(db, 'book_source_filesystem_groups');
  if (!columns.has('book_id')) return;
  // A source/work key is unique independently of book_id. If the kept card
  // already owns the same key, retain its original row and discard the
  // redundant alias before moving the rest. This matters for a reviewed
  // connected component, where several legacy cards can already have been
  // backfilled with the same filesystem identity.
  db.prepare(`
    DELETE FROM book_source_filesystem_groups AS merged
    WHERE merged.book_id = ?
      AND EXISTS (
        SELECT 1 FROM book_source_filesystem_groups AS kept
        WHERE kept.book_id = ?
          AND kept.source_id = merged.source_id
          AND kept.work_key = merged.work_key
      )
  `).run(mergeId, keepId);
  db.prepare(`
    UPDATE book_source_filesystem_groups
    SET book_id = ?, updated_at = unixepoch()
    WHERE book_id = ?
  `).run(keepId, mergeId);
}

/**
 * Preserve both reading records when a user has progress on each duplicate.
 * The furthest position is retained, while the location is selected from the
 * most recently updated non-empty record.
 */
function mergeReadingProgressRows(db: any, keepId: number, mergeId: number): void {
  if (!tableColumns(db, 'reading_progress').has('book_id')) return;

  db.prepare(`
    INSERT INTO reading_progress (
      user_id, book_id, location_cfi, section_id, section_index, section_href,
      fraction, scroll_position, started_at, last_read_at, finished_at, is_completed
    )
    SELECT
      user_id, ?, location_cfi, section_id, section_index, section_href,
      fraction, scroll_position, started_at, last_read_at, finished_at, is_completed
    FROM reading_progress
    WHERE book_id = ?
    ON CONFLICT(user_id, book_id) DO UPDATE SET
      location_cfi = CASE
        WHEN excluded.location_cfi IS NOT NULL
          AND COALESCE(excluded.last_read_at, 0) >= COALESCE(reading_progress.last_read_at, 0)
          THEN excluded.location_cfi
        ELSE reading_progress.location_cfi
      END,
      section_id = CASE
        WHEN excluded.section_id IS NOT NULL
          AND COALESCE(excluded.last_read_at, 0) >= COALESCE(reading_progress.last_read_at, 0)
          THEN excluded.section_id
        ELSE reading_progress.section_id
      END,
      section_index = CASE
        WHEN excluded.section_index IS NOT NULL
          AND COALESCE(excluded.last_read_at, 0) >= COALESCE(reading_progress.last_read_at, 0)
          THEN excluded.section_index
        ELSE reading_progress.section_index
      END,
      section_href = CASE
        WHEN excluded.section_href IS NOT NULL
          AND COALESCE(excluded.last_read_at, 0) >= COALESCE(reading_progress.last_read_at, 0)
          THEN excluded.section_href
        ELSE reading_progress.section_href
      END,
      fraction = CASE
        WHEN reading_progress.fraction IS NULL THEN excluded.fraction
        WHEN excluded.fraction IS NULL THEN reading_progress.fraction
        WHEN excluded.fraction > reading_progress.fraction THEN excluded.fraction
        ELSE reading_progress.fraction
      END,
      scroll_position = MAX(reading_progress.scroll_position, excluded.scroll_position),
      started_at = CASE
        WHEN reading_progress.started_at IS NULL THEN excluded.started_at
        WHEN excluded.started_at IS NULL THEN reading_progress.started_at
        WHEN excluded.started_at < reading_progress.started_at THEN excluded.started_at
        ELSE reading_progress.started_at
      END,
      last_read_at = CASE
        WHEN COALESCE(excluded.last_read_at, 0) > COALESCE(reading_progress.last_read_at, 0)
          THEN excluded.last_read_at
        ELSE reading_progress.last_read_at
      END,
      finished_at = CASE
        WHEN reading_progress.finished_at IS NULL THEN excluded.finished_at
        WHEN excluded.finished_at IS NULL THEN reading_progress.finished_at
        WHEN excluded.finished_at > reading_progress.finished_at THEN excluded.finished_at
        ELSE reading_progress.finished_at
      END,
      is_completed = MAX(reading_progress.is_completed, excluded.is_completed)
  `).run(keepId, mergeId);
  db.prepare(`DELETE FROM reading_progress WHERE book_id = ?`).run(mergeId);
}

/** Keep the most recently chosen reading-list status instead of silently dropping it. */
function mergeReadingListRows(db: any, keepId: number, mergeId: number): void {
  if (!tableColumns(db, 'user_reading_list').has('book_id')) return;

  db.prepare(`
    INSERT INTO user_reading_list (user_id, book_id, status, created_at, updated_at)
    SELECT user_id, ?, status, created_at, updated_at
    FROM user_reading_list
    WHERE book_id = ?
    ON CONFLICT(user_id, book_id) DO UPDATE SET
      status = CASE
        WHEN COALESCE(excluded.updated_at, 0) >= COALESCE(user_reading_list.updated_at, 0)
          THEN excluded.status
        ELSE user_reading_list.status
      END,
      created_at = CASE
        WHEN user_reading_list.created_at IS NULL THEN excluded.created_at
        WHEN excluded.created_at IS NULL THEN user_reading_list.created_at
        WHEN excluded.created_at < user_reading_list.created_at THEN excluded.created_at
        ELSE user_reading_list.created_at
      END,
      updated_at = MAX(user_reading_list.updated_at, excluded.updated_at)
  `).run(keepId, mergeId);
  db.prepare(`DELETE FROM user_reading_list WHERE book_id = ?`).run(mergeId);
}

// ─── Service ────────────────────────────────────────────────────────────────

export const deduplicationService = {

  /**
   * Level 1: Exact match — O(1) lookups
   * Check if this book already exists by MD5, ISBN, or external ID
   */
  findExactDuplicate(params: {
    md5?: string;
    isbn?: string;
    flibId?: number;
    libgenId?: number;
    inpxSourceId?: number;
    inpxLibId?: string;
  }): number | null {
    const db = getDb();

    // 1. MD5 file hash
    if (params.md5) {
      const result = db.prepare(`
        SELECT book_id FROM book_files WHERE md5 = ? LIMIT 1
      `).get(params.md5) as { book_id: number } | undefined;
      if (result) return result.book_id;
    }

    // 2. ISBN
    if (params.isbn) {
      const normalized = params.isbn.replace(/[\-\s]/g, '');
      const result = db.prepare(`
        SELECT id FROM books WHERE isbn = ? AND deleted_at IS NULL LIMIT 1
      `).get(normalized) as { id: number } | undefined;
      if (result) return result.id;
    }

    // 3. Flib ID
    if (params.flibId) {
      const result = db.prepare(`
        SELECT book_id FROM book_source_flib WHERE flib_id = ? LIMIT 1
      `).get(params.flibId) as { book_id: number } | undefined;
      if (result) return result.book_id;
    }

    // 4. LibGen ID
    if (params.libgenId) {
      const result = db.prepare(`
        SELECT book_id FROM book_source_libgen WHERE libgen_id = ? LIMIT 1
      `).get(params.libgenId) as { book_id: number } | undefined;
      if (result) return result.book_id;
    }

    // 5. INPX source + lib ID (unique within source)
    if (params.inpxSourceId && params.inpxLibId) {
      const result = db.prepare(`
        SELECT book_id FROM book_source_inpx_records WHERE source_id = ?1 AND lib_id = ?2
        UNION ALL
        SELECT book_id FROM book_source_inpx WHERE source_id = ?1 AND lib_id = ?2
        LIMIT 1
      `).get(params.inpxSourceId, params.inpxLibId) as { book_id: number } | undefined;
      if (result) return result.book_id;
    }

    return null;
  },

  /**
   * Level 2: Fuzzy match — find candidates by normalized title + year
   * Returns sorted by score descending
   */
  findFuzzyCandidates(
    title: string,
    authors: string[],
    year?: number | null,
    limit = 5,
  ): DuplicateCandidate[] {
    const db = getDb();
    const normTitle = normalizeTitle(title);
    if (!normTitle || !isSafeTitleForDedup(title)) return [];

    // Get candidates with same normalized title
    const rows = db.prepare(`
      SELECT b.id, b.title, b.author, b.year
      FROM books b
      WHERE b.deleted_at IS NULL
        AND LOWER(REPLACE(REPLACE(b.title, 'ё', 'е'), '  ', ' ')) = ?
      LIMIT 100
    `).all(normTitle) as { id: number; title: string; author: string | null; year: number | null }[];

    if (rows.length === 0) return [];

    // Score each candidate
    const candidates: DuplicateCandidate[] = [];

    for (const row of rows) {
      if (!isSafeTitleForDedup(row.title)) continue;
      // Get authors for this book
      const bookAuthors = (db.prepare(`
        SELECT ea.name FROM book_authors ba
        JOIN enum_authors ea ON ba.author_id = ea.id
        WHERE ba.book_id = ?
      `).all(row.id) as { name: string }[]).map(r => r.name);

      // Title similarity (already exact match on normalized)
      const titleScore = 1.0;

      // Author similarity
      const authorScore = authors.length > 0 || bookAuthors.length > 0
        ? jaccardSimilarity(authors, bookAuthors)
        : 0.5; // both unknown → neutral

      // Year match
      const yearScore = (year && row.year)
        ? (year === row.year ? 1.0 : Math.abs(year - row.year) <= 1 ? 0.5 : 0.0)
        : 0.5; // unknown → neutral

      const score = 0.5 * titleScore + 0.3 * authorScore + 0.2 * yearScore;

      if (score >= 0.7) {
        candidates.push({
          bookId: row.id,
          title: row.title,
          author: row.author,
          year: row.year,
          score,
          method: score >= 0.95 ? 'exact_title_author' : 'fuzzy',
        });
      }
    }

    return candidates.sort((a, b) => b.score - a.score).slice(0, limit);
  },

  /**
   * Combined: try exact first, then fuzzy
   * Returns book ID if duplicate found, null otherwise
   */
  findDuplicate(params: {
    title: string;
    authors: string[];
    year?: number | null;
    md5?: string;
    isbn?: string;
    flibId?: number;
    libgenId?: number;
    inpxSourceId?: number;
    inpxLibId?: string;
    autoMergeThreshold?: number;
  }): { bookId: number; method: string } | null {
    const threshold = params.autoMergeThreshold ?? 0.85;

    // Exact match first
    const exactId = this.findExactDuplicate(params);
    if (exactId) return { bookId: exactId, method: 'exact' };

    // Fuzzy match
    const candidates = this.findFuzzyCandidates(params.title, params.authors, params.year, 1);
    if (candidates.length > 0 && candidates[0].score >= threshold) {
      return { bookId: candidates[0].bookId, method: candidates[0].method };
    }

    return null;
  },

  /**
   * Merge book B into book A (A is kept, B is deleted)
   *
   * Strategy:
   * - For each field: if A is empty and B is filled → take B
   * - If both filled: prefer Russian, then longer, then higher quality
   * - Move all files from B to A
   * - Move all source links from B to A
   */
  mergeBooks(keepId: number, mergeId: number, reason = 'manual'): MergeResult {
    const db = getDb();
    return db.transaction(() => {
    const fieldsUpdated: string[] = [];

    const keep = db.prepare(`SELECT * FROM books WHERE id = ?`).get(keepId) as any;
    const merge = db.prepare(`SELECT * FROM books WHERE id = ?`).get(mergeId) as any;

    if (!keep || !merge) {
      throw new Error(`Book not found: keep=${keepId}, merge=${mergeId}`);
    }

    // Merge scalar fields
    const fieldsToMerge = ['publisher_id', 'rating_count', 'language_id'];

    const updates: string[] = [];
    const values: any[] = [];
    const queueFieldUpdate = (column: string, value: unknown): void => {
      updates.push(`${column} = ?`);
      values.push(value);
      fieldsUpdated.push(column);
    };

    for (const column of fieldsToMerge) {
      const keepVal = keep[column];
      const mergeVal = merge[column];

      if (keepVal != null && keepVal !== '') continue; // A already has value
      if (mergeVal == null || mergeVal === '') continue; // B has nothing
      queueFieldUpdate(column, mergeVal);
    }

    const keepIsbn = normalizeIsbn(keep.isbn);
    const mergeIsbn = normalizeIsbn(merge.isbn);
    if (!keepIsbn && mergeIsbn) queueFieldUpdate('isbn', mergeIsbn);
    else if (keepIsbn && keep.isbn !== keepIsbn) queueFieldUpdate('isbn', keepIsbn);
    const canonicalIsbn = canonicalIsbnKey(keepIsbn || mergeIsbn);
    if (canonicalIsbn && keep.isbn_key !== canonicalIsbn) queueFieldUpdate('isbn_key', canonicalIsbn);

    const keepYear = normalizePublicationYear(keep.year);
    const mergeYear = normalizePublicationYear(merge.year);
    if (!keepYear && mergeYear) queueFieldUpdate('year', mergeYear);

    const keepPages = normalizePageCount(keep.pages);
    const mergePages = normalizePageCount(merge.pages);
    if (!keepPages && mergePages) queueFieldUpdate('pages', mergePages);

    const keepRating = normalizeBookRating(keep.rating);
    const mergeRating = normalizeBookRating(merge.rating);
    if (!keepRating && mergeRating) queueFieldUpdate('rating', mergeRating);

    if (!isRealCoverPath(keep.cover_path) && isRealCoverPath(merge.cover_path)) {
      queueFieldUpdate('cover_path', merge.cover_path);
    }

    // ── Title: compare quality, pick best ──
    {
      const keepTitle = keep.title as string | null;
      const mergeTitle = merge.title as string | null;
      if (keepTitle && mergeTitle) {
        const keepQ = titleQuality(keepTitle);
        const mergeQ = titleQuality(mergeTitle);
        // Upgrade if B is significantly better quality
        if (mergeQ > keepQ + 5) {
          updates.push('title = ?', 'title_sort = ?');
          values.push(mergeTitle, naturalSortKey(mergeTitle));
          fieldsUpdated.push('title');
        }
      } else if (!keepTitle && mergeTitle) {
        updates.push('title = ?', 'title_sort = ?');
        values.push(mergeTitle, naturalSortKey(mergeTitle));
        fieldsUpdated.push('title');
      }
    }

    // ── Author: prefer filled, then better quality ──
    {
      const keepAuthor = keep.author as string | null;
      const mergeAuthor = merge.author as string | null;
      if (!keepAuthor && mergeAuthor) {
        updates.push('author = ?', 'author_sort = ?');
        values.push(mergeAuthor, naturalSortKey(mergeAuthor));
        fieldsUpdated.push('author');
      }
    }

    // ── Description: prefer longer, then Russian ──
    {
      const keepDesc = keep.description as string | null;
      const mergeDesc = merge.description as string | null;
      if (!keepDesc && mergeDesc) {
        updates.push('description = ?');
        values.push(mergeDesc);
        fieldsUpdated.push('description');
      } else if (keepDesc && mergeDesc && !fieldsUpdated.includes('description')) {
        const keepUseful = cleanBookDescription(keepDesc, keep.title, keep.author ? [keep.author] : []);
        const mergeUseful = cleanBookDescription(mergeDesc, merge.title, merge.author ? [merge.author] : []);
        if ((!keepUseful && mergeUseful) || (keepUseful && mergeUseful && mergeDesc.length > keepDesc.length * 1.5)) {
          updates.push('description = ?');
          values.push(mergeDesc);
          fieldsUpdated.push('description');
        }
      }
    }

    if (updates.length > 0) {
      values.push(keepId);
      db.prepare(`UPDATE books SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    }

    // Move files from B to A
    const filesMoved = bookFileService.reassignFiles(mergeId, keepId);

    // Move source links, junctions and per-user unique rows.
    moveFilesystemWorkGroups(db, keepId, mergeId);
    for (const spec of MERGE_INSERT_IGNORE_TABLES) {
      mergeBookRows(db, spec, keepId, mergeId);
    }
    mergeReadingProgressRows(db, keepId, mergeId);
    mergeReadingListRows(db, keepId, mergeId);

    if (keep.library_id == null && merge.library_id != null) {
      assignBookLibrary(db, keepId, merge.library_id);
      fieldsUpdated.push('library_id');
    } else {
      mirrorBookLibraryMembership(db, keepId, keep.library_id);
    }
    db.prepare(`DELETE FROM book_library_memberships WHERE book_id = ?`).run(mergeId);

    // Rows without a book-level uniqueness constraint can be reassigned directly.
    for (const table of MERGE_UPDATE_BOOK_ID_TABLES) {
      updateBookIdRows(db, table, keepId, mergeId);
    }
    if (tableColumns(db, 'inpx_compilations').has('output_book_id')) {
      db.prepare(`UPDATE inpx_compilations SET output_book_id = ? WHERE output_book_id = ?`)
        .run(keepId, mergeId);
    }
    if (tableColumns(db, 'inpx_compilation_items').has('book_id')) {
      db.prepare(`UPDATE inpx_compilation_items SET book_id = ? WHERE book_id = ?`)
        .run(keepId, mergeId);
    }

    recalculateStoredBookDataQuality(db, keepId);
    upsertBookFtsIdentity(db, keepId);

    // Soft-delete merged book
    db.prepare(`
      INSERT INTO book_merge_events (
        kept_book_id, merged_book_id, reason, fields_updated,
        merged_book_snapshot, files_moved, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, unixepoch())
    `).run(
      keepId,
      mergeId,
      reason,
      JSON.stringify(fieldsUpdated),
      JSON.stringify({
        title: merge.title,
        author: merge.author,
        year: merge.year,
        isbn: merge.isbn,
        language_id: merge.language_id,
        publisher_id: merge.publisher_id,
        description: merge.description,
        cover_path: merge.cover_path,
      }),
      filesMoved,
    );
    db.prepare(`UPDATE books SET deleted_at = unixepoch() WHERE id = ?`).run(mergeId);

    return { keptBookId: keepId, mergedBookId: mergeId, fieldsUpdated, filesMoved };
    })();
  },

  /**
   * Merge a connected review component as one SQLite transaction. Individual
   * merge events are still retained, while a later failure rolls all previous
   * card moves in this component back as well.
   */
  mergeBooksBatch(keepId: number, mergeIds: number[], reason = 'manual_batch'): MergeResult[] {
    const uniqueMergeIds = [...new Set(mergeIds)].filter(id => id !== keepId);
    if (uniqueMergeIds.length === 0) return [];
    const db = getDb();
    return db.transaction(() => uniqueMergeIds.map(mergeId =>
      deduplicationService.mergeBooks(keepId, mergeId, reason),
    ))();
  },

  /**
   * Batch: run fuzzy dedup scan on all books (background task)
   * Returns pairs of potential duplicates for review
   */
  scanForDuplicates(batchSize = 1000): { bookA: number; bookB: number; score: number; method: string }[] {
    const db = getDb();
    const duplicates: { bookA: number; bookB: number; score: number; method: string }[] = [];

    // Find books with same normalized title
    const groups = db.prepare(`
      SELECT LOWER(REPLACE(REPLACE(title, 'ё', 'е'), '  ', ' ')) as norm_title,
             GROUP_CONCAT(id) as ids, COUNT(*) as cnt
      FROM books
      WHERE deleted_at IS NULL
      GROUP BY norm_title
      HAVING cnt > 1
      LIMIT ?
    `).all(batchSize) as { norm_title: string; ids: string; cnt: number }[];

    for (const group of groups) {
      const ids = group.ids.split(',').map(Number);
      if (ids.length < 2) continue;

      // Compare first pair (most common case)
      for (let i = 0; i < ids.length - 1 && i < 3; i++) {
        for (let j = i + 1; j < ids.length && j < 4; j++) {
          const authorsA = (db.prepare(`
            SELECT ea.name FROM book_authors ba JOIN enum_authors ea ON ba.author_id = ea.id WHERE ba.book_id = ?
          `).all(ids[i]) as { name: string }[]).map(r => r.name);
          const authorsB = (db.prepare(`
            SELECT ea.name FROM book_authors ba JOIN enum_authors ea ON ba.author_id = ea.id WHERE ba.book_id = ?
          `).all(ids[j]) as { name: string }[]).map(r => r.name);

          const authorScore = jaccardSimilarity(authorsA, authorsB);
          if (authorScore >= 0.5) {
            duplicates.push({
              bookA: ids[i],
              bookB: ids[j],
              score: 0.5 + 0.3 * authorScore + 0.2,
              method: 'fuzzy_batch',
            });
          }
        }
      }
    }

    return duplicates;
  },
};
