import { getDb, naturalSortKey } from '@/libs/database';
import { canonicalIsbnKey } from '@/services/metadata/metadataNormalizer';
import {
  clearBookRelations,
  getOrCreateLanguageId,
  getOrCreatePublisherId,
  saveBookRelations,
} from '@/services/books/bookRelationWriter';
import {
  getBookSeriesForCreate,
  saveBookSeries,
} from '@/services/books/bookSeriesWriter';
import { applyBookMutation, hasBookMutationUpdates } from '@/services/books/bookMutationWriter';
import {
  BookMutationValidationError,
  type ParsedBookEditorMutation,
} from '@/services/books/bookMutationInput';
import {
  assignBookLibrary,
  getBookLibraryIds,
  mirrorBookLibraryMembership,
} from '@/services/books/bookLibraryAssignment';
import {
  CATALOG_BOOK_COLUMNS,
  CATALOG_BOOK_COLUMNS_WITHOUT_DESCRIPTION,
  LIST_BOOK_COLUMNS,
  mapBookRow,
  RELATION_SUBQUERIES,
} from '@/services/books/bookRowMapper';
import { hydrateBookListRows } from '@/services/books/bookListRowHydrator';
import { toBookListItem, type BookListItem } from '@/services/books/bookListDto';
import { createBookFtsPrefixQuery, createSqlContainsPattern } from '@/services/books/bookSearch';
import {
  buildBookListCursorPredicate,
  encodeBookListCursor,
  type BookListCursorPayload,
} from '@/services/books/bookListCursor';
import {
  getBookListOrder,
  normalizeBookListSort,
  type BookListSort,
} from '@/services/books/bookListSort';
import { upsertBookFtsIdentity } from '@/services/books/bookFtsIdentity';
import {
  evaluateMetadataQuality,
} from '@/services/metadata/metadataQuality';
import { Book, BookSection } from '@/types';

export { RELATION_SUBQUERIES } from '@/services/books/bookRowMapper';

// ─── Filters cache ──────────────────────────────────────────────────────────
export interface FiltersMeta {
  genres: string[];
  genreGroups: { group: string; genres: string[] }[];
  authorCount: number;
  seriesCount: number;
  tagCount: number;
}

export interface BookListResult {
  books: Book[];
  total: number;
  nextCursor?: string;
  previousCursor?: string;
  hasNext: boolean;
  hasPrevious: boolean;
}

export interface CatalogBookListResult extends Omit<BookListResult, 'books'> {
  books: BookListItem[];
}

export interface BookListOptions {
  q?: string;
  page?: number;
  limit?: number;
  includeDeleted?: boolean;
  genres?: string[];
  authors?: string[];
  authorIds?: number[];
  series?: string[];
  tags?: string[];
  sortBy?: BookListSort;
  cursor?: BookListCursorPayload;
  libraryId?: number;
  userId?: number;
  projection?: 'full' | 'catalog';
  /** List-mode cards render an annotation; grid cards intentionally omit it. */
  includeDescription?: boolean;
}

interface ComputedFiltersMeta extends FiltersMeta {
  bookCount: number;
}

interface FilterCacheInvalidationOptions {
  /** Undefined invalidates every library; [] only clears in-memory caches. */
  libraryIds?: Iterable<number | null | undefined>;
  /** Defer the database write while a bulk operation is still in progress. */
  persist?: boolean;
}

export interface BookMutationOptions {
  /** Used by scanners to batch one persisted cache invalidation at completion. */
  deferFilterCachePersistence?: boolean;
  /** Avoids an extra lookup when a caller already knows the book's library. */
  libraryId?: number;
}

interface FiltersCacheEntry {
  data: FiltersMeta;
  ts: number;
  /** Persisted cache generation, used to see updates written by scan workers. */
  persistedAt?: number;
}

const _filtersCache = new Map<string, FiltersCacheEntry>();
const FILTERS_CACHE_TTL = 300_000; // 5 min
const _deferredFilterCacheLibraries = new Set<number>();
let _allFilterCachesDeferred = false;

// ─── Count cache ─────────────────────────────────────────────────────────────
interface CountCacheEntry {
  count: number;
  ts: number;
  /** null means a count across every library and must be invalidated by any mutation. */
  libraryId: number | null;
}

const _countCache = new Map<string, CountCacheEntry>();
const COUNT_CACHE_TTL = 60_000; // 1 min
const COUNT_CACHE_MAX_ENTRIES = 512;

function getCachedCount(key: string, now: number): number | undefined {
  const cached = _countCache.get(key);
  if (!cached) return undefined;
  if (now - cached.ts >= COUNT_CACHE_TTL) {
    _countCache.delete(key);
    return undefined;
  }

  // Map insertion order gives us a small dependency-free LRU.
  _countCache.delete(key);
  _countCache.set(key, cached);
  return cached.count;
}

function storeCachedCount(
  key: string,
  count: number,
  now: number,
  libraryId: number | null,
): void {
  _countCache.delete(key);
  _countCache.set(key, { count, ts: now, libraryId });
  while (_countCache.size > COUNT_CACHE_MAX_ENTRIES) {
    const oldestKey = _countCache.keys().next().value as string | undefined;
    if (oldestKey == null) break;
    _countCache.delete(oldestKey);
  }
}

function invalidateMemoryCaches(libraryIds?: readonly number[]): void {
  if (!libraryIds || libraryIds.length === 0) {
    _filtersCache.clear();
    _countCache.clear();
    return;
  }

  const affected = new Set(libraryIds);
  for (const libraryId of affected) _filtersCache.delete(`meta:${libraryId}`);
  // The all-libraries snapshot and count include every affected library.
  _filtersCache.delete('meta:undefined');

  for (const [key, entry] of _countCache) {
    if (entry.libraryId == null || affected.has(entry.libraryId)) {
      _countCache.delete(key);
    }
  }
}

function getFilterCacheScope(libraryIds: Iterable<number | null | undefined>): number[] {
  return [...new Set(
    [...libraryIds].filter((id): id is number => id != null && Number.isInteger(id) && id > 0),
  )];
}

function isFilterCacheDeferred(libraryId: number | undefined): boolean {
  return _allFilterCachesDeferred || (libraryId != null && _deferredFilterCacheLibraries.has(libraryId));
}

function markFilterCacheFresh(libraryId: number): void {
  _deferredFilterCacheLibraries.delete(libraryId);
}

function assertBookEditorOrganization(
  db: any,
  libraryId: number | null,
  categoryIds: number[] | undefined,
): void {
  if (libraryId != null && !db.prepare(`SELECT 1 FROM libraries WHERE id = ?`).get(libraryId)) {
    throw new BookMutationValidationError('libraryId does not reference an existing library');
  }
  if (!categoryIds || categoryIds.length === 0) return;
  if (libraryId == null) {
    throw new BookMutationValidationError('Categories cannot be assigned without a library');
  }

  const placeholders = categoryIds.map(() => '?').join(', ');
  const categories = db.prepare(`
    SELECT id, library_id
    FROM categories
    WHERE id IN (${placeholders})
  `).all(...categoryIds) as Array<{ id: number; library_id: number }>;
  const foundIds = new Set(categories.map(category => category.id));
  const missingIds = categoryIds.filter(categoryId => !foundIds.has(categoryId));
  if (missingIds.length > 0) {
    throw new BookMutationValidationError('categoryIds contain unknown categories', { categoryIds: missingIds });
  }
  const foreignIds = categories
    .filter(category => category.library_id !== libraryId)
    .map(category => category.id);
  if (foreignIds.length > 0) {
    throw new BookMutationValidationError('Categories must belong to the selected library', {
      categoryIds: foreignIds,
      libraryId,
    });
  }
}

function replaceBookCategoryRows(db: any, bookId: number, categoryIds: number[]): void {
  db.prepare(`DELETE FROM books_to_categories WHERE book_id = ?`).run(bookId);
  const insertCategory = db.prepare(
    `INSERT OR IGNORE INTO books_to_categories (book_id, category_id) VALUES (?, ?)`
  );
  for (const categoryId of categoryIds) insertCategory.run(bookId, categoryId);
}

export function invalidateFiltersCache(options: FilterCacheInvalidationOptions = {}) {
  const hasScopedLibraries = options.libraryIds !== undefined;
  const libraryIds = hasScopedLibraries ? getFilterCacheScope(options.libraryIds!) : [];
  invalidateMemoryCaches(hasScopedLibraries && libraryIds.length > 0 ? libraryIds : undefined);
  if (options.persist === false) {
    if (hasScopedLibraries) {
      for (const libraryId of libraryIds) _deferredFilterCacheLibraries.add(libraryId);
    } else {
      _allFilterCachesDeferred = true;
    }
    return;
  }

  const db = getDb();
  if (!hasScopedLibraries) {
    db.prepare(`DELETE FROM library_filter_cache`).run();
    _deferredFilterCacheLibraries.clear();
    _allFilterCachesDeferred = false;
    return;
  }
  if (libraryIds.length === 0) return;

  db.prepare(`DELETE FROM library_filter_cache WHERE library_id IN (${libraryIds.map(() => '?').join(', ')})`)
    .run(...libraryIds);
  for (const libraryId of libraryIds) markFilterCacheFresh(libraryId);
}

export const bookService = {
  mapRow: mapBookRow,

  findAll(
    options: BookListOptions = {}
  ): BookListResult {
    const db = getDb();
    const {
      q = '',
      page = 1,
      limit = 48,
      includeDeleted = false,
      genres = [],
      authors = [],
      authorIds = [],
      series = [],
      tags = [],
      sortBy = 'year',
      cursor,
      libraryId,
      userId,
      projection = 'full',
      includeDescription = true,
    } = options;
    const listColumns = projection === 'catalog'
      ? (includeDescription ? CATALOG_BOOK_COLUMNS : CATALOG_BOOK_COLUMNS_WITHOUT_DESCRIPTION)
      : LIST_BOOK_COLUMNS;
    const normalizedSort = normalizeBookListSort(sortBy);
    if (cursor && cursor.sort !== normalizedSort) {
      throw new Error('Book-list cursor does not match the requested sort');
    }
    const normalizedPage = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1;
    const normalizedLimit = Number.isFinite(limit) ? Math.min(100, Math.max(1, Math.floor(limit))) : 48;
    const offset = (normalizedPage - 1) * normalizedLimit;
    const deletedFilter = includeDeleted ? '' : 'AND b.deleted_at IS NULL';

    const conditions: string[] = [`1=1 ${deletedFilter}`];
    const params: any[] = [];

    if (libraryId != null) {
      conditions.push(`b.library_id = ?`);
      params.push(libraryId);
    }

    // Full-text search via FTS5
    let hasSearchFilter = false;
    if (q) {
      const ftsQuery = createBookFtsPrefixQuery(q);
      if (ftsQuery) {
        conditions.push(`b.id IN (SELECT rowid FROM books_fts WHERE books_fts MATCH ?)`);
        params.push(ftsQuery);
        hasSearchFilter = true;
      }
    }

    // Genre filter via junction table
    if (genres.length > 0) {
      conditions.push(`b.id IN (
        SELECT bg.book_id FROM book_genres bg
        JOIN enum_genres eg ON bg.genre_id = eg.id
        WHERE eg.name IN (${genres.map(() => '?').join(',')})
      )`);
      params.push(...genres);
    }

    // Author filter via junction table
    if (authors.length > 0) {
      conditions.push(`b.id IN (
        SELECT ba.book_id FROM book_authors ba
        JOIN enum_authors ea ON ba.author_id = ea.id
        WHERE ea.name IN (${authors.map(() => '?').join(',')})
      )`);
      params.push(...authors);
    }

    if (authorIds.length > 0) {
      conditions.push(`b.id IN (
        SELECT ba.book_id FROM book_authors ba
        WHERE ba.author_id IN (${authorIds.map(() => '?').join(',')})
      )`);
      params.push(...authorIds);
    }

    // Series filter via junction table
    if (series.length > 0) {
      conditions.push(`b.id IN (
        SELECT bs.book_id FROM book_series bs
        JOIN enum_series es ON bs.series_id = es.id
        WHERE es.name IN (${series.map(() => '?').join(',')})
      )`);
      params.push(...series);
    }

    // Tags filter via junction table
    if (tags.length > 0) {
      conditions.push(`b.id IN (
        SELECT bt.book_id FROM book_tags bt
        JOIN enum_tags et ON bt.tag_id = et.id
        WHERE et.name IN (${tags.map(() => '?').join(',')})
      )`);
      params.push(...tags);
    }

    const whereClause = conditions.join(' AND ');
    const selectRelations = `
      ,el.code AS _language_code
      ,ep.name AS _publisher_name
      ${userId != null ? ',url.status AS _reading_list_status' : ''}`;
    const listJoins = `
      LEFT JOIN enum_languages el ON el.id = b.language_id
      LEFT JOIN enum_publishers ep ON ep.id = b.publisher_id
      ${userId != null ? 'LEFT JOIN user_reading_list url ON url.user_id = ? AND url.book_id = b.id' : ''}`;
    const selectParams = userId != null ? [userId] : [];

    const countKey = JSON.stringify({ w: whereClause, p: params });
    const now = Date.now();
    const cachedCount = getCachedCount(countKey, now);
    const canUseLibraryActiveIndex = libraryId != null
      && !includeDeleted
      && !hasSearchFilter
      && genres.length === 0
      && authors.length === 0
      && authorIds.length === 0
      && series.length === 0
      && tags.length === 0;
    const total = cachedCount != null
      ? cachedCount
      : (() => {
          // SQLite estimates the primary library as too large for a selective
          // lookup and otherwise scans the 840 MB books table. The partial
          // active-library index is only a few MB and covers this count.
          const countFrom = canUseLibraryActiveIndex
            ? 'books b INDEXED BY idx_books_lib_active'
            : 'books b';
          const count = (db.prepare(`SELECT COUNT(*) as count FROM ${countFrom} WHERE ${whereClause}`).get(...params) as { count: number }).count;
          storeCachedCount(countKey, count, now, libraryId ?? null);
          return count;
        })();

    // Do not turn an out-of-range page into `LIMIT -N`: SQLite interprets a
    // negative limit as unlimited, which can accidentally hydrate a full library.
    if (!cursor && offset >= total) {
      return { books: [], total, hasNext: false, hasPrevious: offset > 0 && total > 0 };
    }

    const sortOrder = getBookListOrder(normalizedSort);
    const orderBy = sortOrder.forward('b');
    const innerWhere = whereClause.replace(/\bb\./g, 'b2.');

    if (cursor) {
      const cursorPredicate = buildBookListCursorPredicate('b2', cursor);
      const innerOrder = (cursor.direction === 'previous' ? sortOrder.reverse : sortOrder.forward)('b2');
      let rows = db.prepare(`
        SELECT ${listColumns} ${selectRelations} FROM books b
        ${listJoins}
        WHERE b.id IN (
          SELECT b2.id
          FROM books b2
          WHERE ${innerWhere} AND ${cursorPredicate.sql}
          ORDER BY ${innerOrder}
          LIMIT ?
        )
        ORDER BY ${orderBy}
      `).all(
        ...selectParams,
        ...params,
        ...cursorPredicate.params,
        normalizedLimit + 1,
      ) as Record<string, any>[];

      const hasExtra = rows.length > normalizedLimit;
      if (hasExtra) {
        rows = cursor.direction === 'previous' ? rows.slice(1) : rows.slice(0, normalizedLimit);
      }
      hydrateBookListRows(db, rows, projection === 'catalog');
      const books = rows.map((row) => {
        const book = mapBookRow(row);
        return projection === 'catalog' ? toBookListItem(book, { includeDescription }) : book;
      });
      const hasPrevious = cursor.direction === 'previous' ? hasExtra : rows.length > 0;
      const hasNext = cursor.direction === 'next' ? hasExtra : rows.length > 0;

      return {
        books,
        total,
        hasNext,
        hasPrevious,
        nextCursor: hasNext && rows.length > 0
          ? encodeBookListCursor(normalizedSort, 'next', rows[rows.length - 1])
          : undefined,
        previousCursor: hasPrevious && rows.length > 0
          ? encodeBookListCursor(normalizedSort, 'previous', rows[0])
          : undefined,
      };
    }

    // For pages near the end, reverse sort direction and use small offset from the other end.
    // This avoids scanning hundreds of thousands of index entries for large OFFSETs.
    const useReversePagination = offset > total / 2;
    const selectionLimit = useReversePagination
      ? Math.min(normalizedLimit, total - offset)
      : normalizedLimit;
    const selectionOffset = useReversePagination
      ? Math.max(0, total - offset - normalizedLimit)
      : offset;
    const innerOrder = (useReversePagination ? sortOrder.reverse : sortOrder.forward)('b2');

    // Deferred join: first select only IDs using the covering index (fast even with large OFFSET),
    // then fetch full data only for the resulting page of rows.
    const rows = db.prepare(`
      SELECT ${listColumns} ${selectRelations} FROM books b
      ${listJoins}
      WHERE b.id IN (
        SELECT b2.id FROM books b2 WHERE ${innerWhere}
        ORDER BY ${innerOrder} LIMIT ? OFFSET ?
      )
      ORDER BY ${orderBy}
    `).all(...selectParams, ...params, selectionLimit, selectionOffset) as Record<string, any>[];
    hydrateBookListRows(db, rows, projection === 'catalog');
    const books = rows.map((row) => {
      const book = mapBookRow(row);
      return projection === 'catalog' ? toBookListItem(book, { includeDescription }) : book;
    });
    const hasPrevious = offset > 0 && rows.length > 0;
    const hasNext = offset + books.length < total;

    return {
      books,
      total,
      hasNext,
      hasPrevious,
      nextCursor: hasNext && rows.length > 0
        ? encodeBookListCursor(normalizedSort, 'next', rows[rows.length - 1])
        : undefined,
      previousCursor: hasPrevious && rows.length > 0
        ? encodeBookListCursor(normalizedSort, 'previous', rows[0])
        : undefined,
    };
  },

  findCatalog(options: Omit<BookListOptions, 'projection'> = {}): CatalogBookListResult {
    const result = this.findAll({ ...options, projection: 'catalog' });
    return { ...result, books: result.books as BookListItem[] };
  },

  findById(id: number): Book | undefined {
    const db = getDb();
    return mapBookRow(db.prepare(
      `SELECT b.* ${RELATION_SUBQUERIES} FROM books b WHERE b.id = ? AND b.deleted_at IS NULL`
    ).get(id));
  },

  /** Find book by MD5 hash of any of its files */
  findByMd5(md5: string): Book | undefined {
    const db = getDb();
    return mapBookRow(db.prepare(`
      SELECT b.* ${RELATION_SUBQUERIES} FROM books b
      WHERE b.id IN (SELECT bf.book_id FROM book_files bf WHERE bf.md5 = ?)
      AND b.deleted_at IS NULL LIMIT 1
    `).get(md5));
  },

  /** Resolve book by numeric id or MD5 hash */
  findByIdOrMd5(idOrHash: string): Book | undefined {
    const numeric = parseInt(idOrHash, 10);
    if (!isNaN(numeric) && String(numeric) === idOrHash) {
      return this.findById(numeric);
    }
    if (/^[0-9a-f]{16,}$/i.test(idOrHash)) {
      return this.findByMd5(idOrHash);
    }
    return undefined;
  },

  /** Find book by file path (searches book_files table) */
  findByPath(filePath: string): Book | undefined {
    const db = getDb();
    return mapBookRow(db.prepare(`
      SELECT b.* ${RELATION_SUBQUERIES} FROM books b
      WHERE b.id IN (SELECT bf.book_id FROM book_files bf WHERE bf.file_path = ?)
      AND b.deleted_at IS NULL LIMIT 1
    `).get(filePath));
  },

  getSections(bookId: number): BookSection[] {
    const db = getDb();
    const rows = db.prepare(
      `SELECT * FROM book_sections WHERE book_id = ? ORDER BY section_index ASC`
    ).all(bookId) as any[];
    return rows.map((row) => ({
      id: row.id,
      bookId: row.book_id,
      index: row.section_index,
      title: row.title,
      href: row.href,
      cfi: row.cfi,
      size: row.size,
      isLinear: Boolean(row.is_linear),
      level: row.level ?? 0,
    }));
  },

  saveSections(bookId: number, sections: Omit<BookSection, 'id' | 'createdAt'>[]): void {
    const db = getDb();
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO book_sections
      (book_id, section_index, title, href, cfi, size, is_linear, level, content_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    db.transaction((secs: Omit<BookSection, 'id' | 'createdAt'>[]) => {
      for (const s of secs) {
        stmt.run(
          bookId, s.index, s.title, s.href,
          s.cfi || null, s.size || null,
          s.isLinear ? 1 : 0, s.level ?? 0,
          (s as any).content_hash || null
        );
      }
    })(sections);
  },

  getSectionContent(bookId: number, sectionIndex: number): string | null {
    const db = getDb();
    const result = db.prepare(
      `SELECT content_hash FROM book_sections WHERE book_id = ? AND section_index = ?`
    ).get(bookId, sectionIndex) as { content_hash: string } | undefined;
    return result?.content_hash || null;
  },

  create(
    book: Omit<Book, 'id' | 'createdAt' | 'updatedAt'>,
    mutationOptions: BookMutationOptions = {},
  ): Book {
    const db = getDb();
    const now = Math.floor(Date.now() / 1000);
    const libraryId = typeof book.libraryId === 'number' && Number.isFinite(book.libraryId) && book.libraryId > 0
      ? book.libraryId
      : null;
    const created = db.transaction((): Book => {
      const languageId = book.language ? getOrCreateLanguageId(db, book.language) : null;
      const publisherId = book.publisher ? getOrCreatePublisherId(db, book.publisher) : null;
      const dataQuality = evaluateMetadataQuality({
        title: book.title,
        author: book.author,
        authors: book.authors,
        description: book.description,
        year: book.year,
        isbn: book.isbn,
        coverPath: book.coverPath,
        publisher: publisherId,
        pages: book.pages,
        language: languageId,
        hasSeries: Boolean(book.series || book.seriesList?.length),
        rating: book.rating,
      }).score;

      const result = db.prepare(`
        INSERT INTO books (
          title, author,
          title_sort, author_sort,
          publisher_id, description, subjects,
          date_added, cover_path, pages,
          isbn, isbn_key, year, rating, rating_count, age_restriction,
          data_quality, primary_source_id,
          language_id, library_id,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        book.title,
        book.author || null,
        naturalSortKey(book.title),
        naturalSortKey(book.author),
        publisherId,
        book.description || null,
        book.subjects ? JSON.stringify(book.subjects) : null,
        book.dateAdded || now,
        book.coverPath || null,
        book.pages || null,
        book.isbn || null,
        canonicalIsbnKey(book.isbn) || null,
        book.year || null,
        book.rating || null,
        book.ratingCount || null,
        book.ageRestriction || null,
        dataQuality,
        book.primarySourceId || null,
        languageId,
        libraryId,
        now,
        now,
      );

      const bookId = result.lastInsertRowid as number;
      mirrorBookLibraryMembership(db, bookId, libraryId);

      saveBookSeries(db, bookId, getBookSeriesForCreate(book));
      saveBookRelations(db, bookId, book);
      upsertBookFtsIdentity(db, bookId);

      return {
        ...book,
        id: bookId,
        dataQuality,
        dateAdded: book.dateAdded || now,
        createdAt: now,
        updatedAt: now,
      };
    })();

    invalidateFiltersCache({
      libraryIds: libraryId == null ? [] : [libraryId],
      persist: !mutationOptions.deferFilterCachePersistence,
    });
    return created;
  },

  update(id: number, updates: Partial<Book>, mutationOptions: BookMutationOptions = {}): Book | null {
    const db = getDb();
    const existing = this.findById(id);
    if (!existing) return null;

    if (!hasBookMutationUpdates(updates)) return existing;
    db.transaction(() => applyBookMutation(db, id, existing, updates))();

    invalidateFiltersCache({
      libraryIds: existing.libraryId == null ? [] : [existing.libraryId],
      persist: !mutationOptions.deferFilterCachePersistence,
    });
    return this.findById(id) ?? null;
  },

  updateFromEditor(
    id: number,
    mutation: ParsedBookEditorMutation,
    mutationOptions: BookMutationOptions = {},
  ): Book | null {
    const db = getDb();
    const existing = this.findById(id);
    if (!existing) return null;

    const metadataChanged = hasBookMutationUpdates(mutation.updates);
    const finalLibraryId = mutation.libraryId !== undefined
      ? mutation.libraryId
      : existing.libraryId ?? null;
    const libraryChanged = mutation.libraryId !== undefined && mutation.libraryId !== existing.libraryId;
    // Categories belong to a library. A library move without an explicit new
    // selection must clear the old library's category links.
    const categoryIds = mutation.categoryIds ?? (libraryChanged ? [] : undefined);
    const categoriesChanged = categoryIds !== undefined;
    if (!metadataChanged && !libraryChanged && !categoriesChanged) return existing;

    db.transaction(() => {
      assertBookEditorOrganization(db, finalLibraryId, categoryIds);
      if (metadataChanged) applyBookMutation(db, id, existing, mutation.updates);
      if (libraryChanged) assignBookLibrary(db, id, finalLibraryId);
      if (categoryIds !== undefined) {
        replaceBookCategoryRows(db, id, categoryIds);
        if (!metadataChanged && !libraryChanged) {
          db.prepare(`UPDATE books SET updated_at = unixepoch() WHERE id = ?`).run(id);
        }
      }
    })();

    invalidateFiltersCache({
      libraryIds: [existing.libraryId, finalLibraryId],
      persist: !mutationOptions.deferFilterCachePersistence,
    });
    return this.findById(id) ?? null;
  },

  delete(id: number, hard = false, mutationOptions: BookMutationOptions = {}): boolean {
    const db = getDb();
    if (hard) {
      const deleted = db.transaction(() => {
        db.prepare(`INSERT INTO books_fts (books_fts, rowid, title, author_text, series_text) VALUES ('delete', ?, '', '', '')`).run(id);
        clearBookRelations(db, id);
        db.prepare(`DELETE FROM book_file_identities WHERE book_id = ?`).run(id);
        db.prepare(`DELETE FROM book_periodical_issues WHERE book_id = ?`).run(id);
        db.prepare(`DELETE FROM book_files WHERE book_id = ?`).run(id);
        db.prepare(`DELETE FROM book_source_inpx WHERE book_id = ?`).run(id);
        db.prepare(`DELETE FROM book_source_flib WHERE book_id = ?`).run(id);
        db.prepare(`DELETE FROM book_source_libgen WHERE book_id = ?`).run(id);
        db.prepare(`DELETE FROM book_source_catalog WHERE book_id = ?`).run(id);
        return db.prepare(`DELETE FROM books WHERE id = ?`).run(id).changes > 0;
      })();
      if (deleted) {
        invalidateFiltersCache({
          libraryIds: mutationOptions.libraryId == null ? undefined : [mutationOptions.libraryId],
          persist: !mutationOptions.deferFilterCachePersistence,
        });
      }
      return deleted;
    }
    const deleted = db.prepare(
      `UPDATE books SET deleted_at = unixepoch() WHERE id = ?`
    ).run(id).changes > 0;
    if (deleted) {
      invalidateFiltersCache({
        libraryIds: mutationOptions.libraryId == null ? undefined : [mutationOptions.libraryId],
        persist: !mutationOptions.deferFilterCachePersistence,
      });
    }
    return deleted;
  },

  restore(id: number): boolean {
    const db = getDb();
    const restored = db.prepare(`UPDATE books SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL`)
      .run(id).changes > 0;
    if (restored) invalidateFiltersCache();
    return restored;
  },

  getBookCategoryIds(bookId: number): number[] {
    const db = getDb();
    return (db.prepare(
      `SELECT category_id FROM books_to_categories WHERE book_id = ?`
    ).all(bookId) as { category_id: number }[]).map((row) => row.category_id);
  },

  replaceBookCategories(bookId: number, categoryIds: number[]): void {
    const db = getDb();
    const book = db.prepare(`SELECT library_id FROM books WHERE id = ?`).get(bookId) as {
      library_id: number | null;
    } | undefined;
    if (!book) return;
    db.transaction(() => {
      assertBookEditorOrganization(db, book.library_id, categoryIds);
      replaceBookCategoryRows(db, bookId, categoryIds);
      db.prepare(`UPDATE books SET updated_at = unixepoch() WHERE id = ?`).run(bookId);
    })();
    invalidateFiltersCache({ libraryIds: [book.library_id] });
  },

  /** Filter metadata is cached per library and recalculated only after a mutation. */
  getFiltersMeta(libraryId?: number): FiltersMeta {
    const cacheKey = `meta:${libraryId}`;
    const cached = _filtersCache.get(cacheKey);
    const now = Date.now();

    // Global metadata has no durable per-library snapshot.
    if (libraryId == null && cached && now - cached.ts < FILTERS_CACHE_TTL) {
      return cached.data;
    }

    const db = getDb();

    // Read the lightweight generation row before trusting memory. Filesystem
    // scans run in a worker process and atomically replace this DB snapshot;
    // checking its timestamp keeps a long-lived Next server from serving
    // stale facets for the next five minutes.
    if (libraryId != null && !isFilterCacheDeferred(libraryId)) {
      const row = db.prepare(`
        SELECT genres_json, genre_groups_json, author_count, series_count, tag_count, computed_at
        FROM library_filter_cache WHERE library_id = ? AND computed_at > 0
      `).get(libraryId) as {
        genres_json: string;
        genre_groups_json: string | null;
        author_count: number;
        series_count: number;
        tag_count: number;
        computed_at: number;
      } | undefined;
      if (row) {
        if (cached && cached.persistedAt === row.computed_at && now - cached.ts < FILTERS_CACHE_TTL) {
          return cached.data;
        }
        try {
          const genres = JSON.parse(row.genres_json) as string[];
          const genreGroups = row.genre_groups_json
            ? JSON.parse(row.genre_groups_json) as FiltersMeta['genreGroups']
            : [{ group: 'Прочее', genres }];
          const result: FiltersMeta = {
            genres,
            genreGroups,
            authorCount: row.author_count,
            seriesCount: row.series_count,
            tagCount: row.tag_count,
          };
          _filtersCache.set(cacheKey, { data: result, ts: now, persistedAt: row.computed_at });
          return result;
        } catch {
          // A manually edited or old cache row must not break the catalog.
          db.prepare(`DELETE FROM library_filter_cache WHERE library_id = ?`).run(libraryId);
        }
      } else {
        // Another process invalidated the durable row. The in-memory value is
        // no longer authoritative and must not hide the cache miss.
        _filtersCache.delete(cacheKey);
      }
    }

    const computed = this._computeFiltersMeta(db, libraryId);
    const result: FiltersMeta = {
      genres: computed.genres,
      genreGroups: computed.genreGroups,
      authorCount: computed.authorCount,
      seriesCount: computed.seriesCount,
      tagCount: computed.tagCount,
    };
    _filtersCache.set(cacheKey, {
      data: result,
      ts: now,
      persistedAt: libraryId != null ? Math.floor(now / 1000) : undefined,
    });

    // Store in DB cache for future module reloads
    if (libraryId != null) {
      this._storeFiltersMeta(db, libraryId, computed);
      markFilterCacheFresh(libraryId);
    }

    return result;
  },

  /**
   * Compute facets by probing reverse junction indexes from the much smaller
   * enum tables. Materializing every active book and scanning that set once
   * per relation is several times slower on 500k+ catalogs.
   */
  _computeFiltersMeta(db: any, libraryId?: number): ComputedFiltersMeta {
    const libraryFilter = libraryId != null ? 'AND b.library_id = ?' : '';
    const rows = db.prepare(`
      SELECT 0 AS sort_order, 'genre' AS kind, name, group_name, NULL AS value
      FROM enum_genres eg
      WHERE EXISTS (
        SELECT 1
        FROM book_genres bg
        CROSS JOIN books b ON b.id = bg.book_id
        WHERE bg.genre_id = eg.id
          AND b.deleted_at IS NULL ${libraryFilter}
      )
      UNION ALL
      SELECT 1, 'author_count', NULL, NULL, COUNT(*)
      FROM enum_authors ea
      WHERE EXISTS (
        SELECT 1
        FROM book_authors ba
        CROSS JOIN books b ON b.id = ba.book_id
        WHERE ba.author_id = ea.id
          AND b.deleted_at IS NULL ${libraryFilter}
      )
      UNION ALL
      SELECT 2, 'series_count', NULL, NULL, COUNT(*)
      FROM enum_series es
      WHERE EXISTS (
        SELECT 1
        FROM book_series bs
        CROSS JOIN books b ON b.id = bs.book_id
        WHERE bs.series_id = es.id
          AND b.deleted_at IS NULL ${libraryFilter}
      )
      UNION ALL
      SELECT 3, 'tag_count', NULL, NULL, COUNT(*)
      FROM enum_tags et
      WHERE EXISTS (
        SELECT 1
        FROM book_tags bt
        CROSS JOIN books b ON b.id = bt.book_id
        WHERE bt.tag_id = et.id
          AND b.deleted_at IS NULL ${libraryFilter}
      )
      UNION ALL
      SELECT 4, 'book_count', NULL, NULL, COUNT(*)
      FROM books b
      WHERE b.deleted_at IS NULL ${libraryFilter}
      ORDER BY sort_order, name COLLATE BINARY
    `).all(...(libraryId != null ? Array(5).fill(libraryId) : [])) as {
      kind: 'genre' | 'author_count' | 'series_count' | 'tag_count' | 'book_count';
      name: string | null;
      group_name: string | null;
      value: number | null;
    }[];

    const genreRows = rows.filter((row) => row.kind === 'genre' && row.name != null) as {
      kind: 'genre'; name: string; group_name: string | null; value: null;
    }[];
    const counters = new Map(rows
      .filter((row) => row.kind !== 'genre')
      .map((row) => [row.kind, row.value ?? 0]));
    const genres = genreRows.map((row) => row.name);
    const groupMap = new Map<string, string[]>();
    for (const row of genreRows) {
      const group = row.group_name || 'Прочее';
      const values = groupMap.get(group) ?? [];
      values.push(row.name);
      groupMap.set(group, values);
    }
    const genreGroups = Array.from(groupMap.entries())
      .map(([group, values]) => ({ group, genres: values }))
      .sort((left, right) => left.group.localeCompare(right.group));

    return {
      genres,
      genreGroups,
      authorCount: counters.get('author_count') ?? 0,
      seriesCount: counters.get('series_count') ?? 0,
      tagCount: counters.get('tag_count') ?? 0,
      bookCount: counters.get('book_count') ?? 0,
    };
  },

  _storeFiltersMeta(db: any, libraryId: number, result: ComputedFiltersMeta): void {
    db.prepare(`
      INSERT OR REPLACE INTO library_filter_cache
        (library_id, genres_json, genre_groups_json, author_count, series_count, tag_count, book_count, computed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, unixepoch())
    `).run(
      libraryId,
      JSON.stringify(result.genres),
      JSON.stringify(result.genreGroups),
      result.authorCount, result.seriesCount, result.tagCount, result.bookCount,
    );
  },

  /** Recompute all libraries, or only the libraries changed by a bulk operation. */
  recomputeFilterCache(libraryIds?: Iterable<number | null | undefined>): void {
    const db = getDb();
    const scope = libraryIds === undefined
      ? (db.prepare(`SELECT id FROM libraries`).all() as { id: number }[]).map((row) => row.id)
      : getFilterCacheScope(libraryIds);
    if (scope.length === 0) return;

    console.log(`[FilterCache] recomputing for ${scope.length} libraries...`);
    const t0 = Date.now();

    for (const libraryId of scope) {
      const result = this._computeFiltersMeta(db, libraryId);
      this._storeFiltersMeta(db, libraryId, result);
      markFilterCacheFresh(libraryId);
    }

    // Invalidate in-memory cache so next request picks up fresh DB values
    _filtersCache.clear();
    _countCache.clear();
    if (libraryIds === undefined) {
      _deferredFilterCacheLibraries.clear();
      _allFilterCachesDeferred = false;
    }
    console.log(`[FilterCache] done in ${Date.now() - t0}ms`);
  },

  searchFilters(type: 'authors' | 'series' | 'tags', query: string, libraryId?: number, limit = 50): string[] {
    const db = getDb();
    const search = {
      authors: { enumTable: 'enum_authors', enumAlias: 'ea', junctionTable: 'book_authors', junctionAlias: 'ba', relationColumn: 'author_id' },
      series: { enumTable: 'enum_series', enumAlias: 'es', junctionTable: 'book_series', junctionAlias: 'bs', relationColumn: 'series_id' },
      tags: { enumTable: 'enum_tags', enumAlias: 'et', junctionTable: 'book_tags', junctionAlias: 'bt', relationColumn: 'tag_id' },
    }[type];
    const libraryCondition = libraryId != null ? 'AND b.library_id = ?' : '';
    const normalizedLimit = Number.isFinite(limit) ? Math.min(100, Math.max(1, Math.floor(limit))) : 50;
    const params: unknown[] = [createSqlContainsPattern(query.trim())];
    if (libraryId != null) params.push(libraryId);

    return (db.prepare(`
      WITH matched AS MATERIALIZED (
        SELECT ${search.enumAlias}.id, ${search.enumAlias}.name
        FROM ${search.enumTable} ${search.enumAlias}
        WHERE ${search.enumAlias}.name LIKE ? ESCAPE '!'
      )
      SELECT matched.name
      FROM matched
      WHERE EXISTS (
        SELECT 1
        FROM ${search.junctionTable} ${search.junctionAlias}
        CROSS JOIN books b ON b.id = ${search.junctionAlias}.book_id
        WHERE ${search.junctionAlias}.${search.relationColumn} = matched.id
          AND b.deleted_at IS NULL ${libraryCondition}
      )
      ORDER BY matched.name
      LIMIT ?
    `).all(...params, normalizedLimit) as { name: string }[]).map(r => r.name);
  },

  // ─── Library membership helpers ───────────────────────────────────────────

  /** Move a book to a different library. */
  moveBookToLibrary(bookId: number, libraryId: number): void {
    const db = getDb();
    db.transaction(() => assignBookLibrary(db, bookId, libraryId))();
    invalidateFiltersCache();
  },

  /** Assign a book to a library. Kept for compatibility with older callers. */
  addBookToLibrary(bookId: number, libraryId: number): void {
    const db = getDb();
    db.transaction(() => assignBookLibrary(db, bookId, libraryId))();
    invalidateFiltersCache();
  },

  /** Clear the book's library when it matches the requested one. */
  removeBookFromLibrary(bookId: number, libraryId: number): void {
    const db = getDb();
    const current = db.prepare(`SELECT library_id FROM books WHERE id = ?`)
      .get(bookId) as { library_id: number | null } | undefined;
    if (current?.library_id === libraryId) {
      db.transaction(() => assignBookLibrary(db, bookId, null))();
    } else {
      db.prepare(`DELETE FROM book_library_memberships WHERE book_id = ? AND library_id = ?`).run(bookId, libraryId);
    }
    invalidateFiltersCache();
  },

  /** Get the single library ID a book belongs to, returned as an array for older callers. */
  getBookLibraries(bookId: number): number[] {
    const db = getDb();
    return getBookLibraryIds(db, bookId);
  },
};
