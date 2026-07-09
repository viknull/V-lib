import { getDb, normalizeYo, naturalSortKey } from '@/libs/database';
import { Book, BookSection, ReadingListStatus } from '@/types';

// ─── Filters cache ──────────────────────────────────────────────────────────
const _filtersCache = new Map<number | undefined, { data: any; ts: number }>();
const FILTERS_CACHE_TTL = 300_000; // 5 min

// ─── Count cache ─────────────────────────────────────────────────────────────
const _countCache = new Map<string, { count: number; ts: number }>();
const COUNT_CACHE_TTL = 60_000; // 1 min

export function invalidateFiltersCache() {
  _filtersCache.clear();
  _countCache.clear();
}

/** Correlated subqueries that resolve junction-table data via GROUP_CONCAT.
 *  Append to any `SELECT b.* ...` query (requires alias `b` for books table). */
export const RELATION_SUBQUERIES = `
  ,(SELECT GROUP_CONCAT(ea.name, '|||') FROM book_authors ba JOIN enum_authors ea ON ba.author_id = ea.id WHERE ba.book_id = b.id ORDER BY ba.position) AS _authors
  ,(SELECT GROUP_CONCAT(eg.name, '|||') FROM book_genres bg JOIN enum_genres eg ON bg.genre_id = eg.id WHERE bg.book_id = b.id) AS _genres
  ,(SELECT GROUP_CONCAT(et.name, '|||') FROM book_tags bt JOIN enum_tags et ON bt.tag_id = et.id WHERE bt.book_id = b.id) AS _tags
  ,(SELECT json_group_array(json_object('name',es.name,'index',bseries.series_index,'position',bseries.position)) FROM book_series bseries JOIN enum_series es ON es.id = bseries.series_id WHERE bseries.book_id = b.id ORDER BY bseries.position) AS _series_json
  ,(SELECT el.code FROM enum_languages el WHERE el.id = b.language_id) AS _language_code
  ,(SELECT ep.name FROM enum_publishers ep WHERE ep.id = b.publisher_id) AS _publisher_name
  ,(SELECT json_object('formats',(SELECT GROUP_CONCAT(fmt,'|||') FROM (SELECT DISTINCT format AS fmt FROM book_files WHERE book_id=b.id)),'pp',MAX(CASE WHEN bf.is_primary=1 THEN bf.file_path END),'pf',MAX(CASE WHEN bf.is_primary=1 THEN bf.format END),'sz',COALESCE(SUM(bf.file_size),0)) FROM book_files bf WHERE bf.book_id=b.id) AS _files_json
`;

const LIST_BOOK_COLUMNS = `
  b.id, b.title, b.author, b.year, b.description, b.pages, b.rating, b.rating_count,
  b.cover_path, b.data_quality, b.primary_source_id, b.date_added, b.created_at,
  b.updated_at, b.deleted_at
`;

function splitJoined(v: string | null | undefined): string[] | undefined {
  return v ? v.split('|||') : undefined;
}

function mapBook(row: any): Book {
  if (!row) return undefined as any;
  let seriesList: { name: string; index?: number; position: number }[] | undefined;
  if (row._series_json) {
    try { seriesList = JSON.parse(row._series_json); } catch { seriesList = undefined; }
  }
  const primarySeries = seriesList?.[0];

  return {
    id: row.id,
    title: row.title,
    author: row.author,
    authors: splitJoined(row._authors),
    year: row.year ?? undefined,
    description: row.description,
    isbn: row.isbn ?? undefined,
    language: row._language_code ?? undefined,
    publisher: row._publisher_name ?? row.publisher ?? undefined,
    // Primary series (first by position) for backward compat; full list in seriesList
    series: primarySeries?.name ?? undefined,
    seriesIndex: primarySeries?.index ?? undefined,
    seriesList,
    pages: row.pages ?? undefined,
    rating: row.rating ?? undefined,
    ratingCount: row.rating_count ?? undefined,
    ageRestriction: row.age_restriction ?? undefined,
    coverPath: row.cover_path,
    dataQuality: row.data_quality ?? undefined,
    primarySourceId: row.primary_source_id ?? undefined,
    genres: splitJoined(row._genres),
    tags: splitJoined(row._tags),
    subjects: row.subjects ? (() => { try { return JSON.parse(row.subjects); } catch { return []; } })() : undefined,
    // File info (from _files_json combined subquery)
    ...(() => {
      if (!row._files_json) return {};
      try {
        const f = JSON.parse(row._files_json);
        return {
          formats: f.formats ? f.formats.split('|||') : undefined,
          primaryFilePath: f.pp ?? undefined,
          primaryFormat: f.pf ? f.pf.toUpperCase() : undefined,
          totalFileSize: f.sz ?? undefined,
        };
      } catch { return {}; }
    })(),
    // Organization — libraryId not stored on books; populated by query context when needed
    dateAdded: row.date_added,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    readingListStatus: (row._reading_list_status as ReadingListStatus | null | undefined) ?? null,
  };
}

// ─── Enum helpers ──────────────────────────────────────────────────────────

function getOrCreateAuthorId(db: any, name: string): number {
  db.prepare(`INSERT OR IGNORE INTO enum_authors (name) VALUES (?)`).run(name);
  return (db.prepare(`SELECT id FROM enum_authors WHERE name = ?`).get(name) as { id: number }).id;
}

function getOrCreateGenreId(db: any, name: string, groupName?: string | null): number {
  const parentRow = groupName
    ? (db.prepare(`SELECT id FROM enum_genres WHERE name = ?`).get(groupName) as { id: number } | undefined)
    : undefined;
  db.prepare(`
    INSERT INTO enum_genres (name, group_name, parent_id) VALUES (?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET
      group_name = COALESCE(excluded.group_name, group_name),
      parent_id  = COALESCE(parent_id, excluded.parent_id)
  `).run(name, groupName || null, parentRow?.id ?? null);
  return (db.prepare(`SELECT id FROM enum_genres WHERE name = ?`).get(name) as { id: number }).id;
}

function getOrCreateSeriesId(db: any, name: string): number {
  db.prepare(`INSERT OR IGNORE INTO enum_series (name) VALUES (?)`).run(name);
  return (db.prepare(`SELECT id FROM enum_series WHERE name = ?`).get(name) as { id: number }).id;
}

function getOrCreateTagId(db: any, name: string): number {
  db.prepare(`INSERT OR IGNORE INTO enum_tags (name) VALUES (?)`).run(name);
  return (db.prepare(`SELECT id FROM enum_tags WHERE name = ?`).get(name) as { id: number }).id;
}

function getOrCreateLanguageId(db: any, code: string): number {
  db.prepare(`INSERT OR IGNORE INTO enum_languages (code) VALUES (?)`).run(code);
  return (db.prepare(`SELECT id FROM enum_languages WHERE code = ?`).get(code) as { id: number }).id;
}

function getOrCreatePublisherId(db: any, name: string): number {
  db.prepare(`INSERT OR IGNORE INTO enum_publishers (name) VALUES (?)`).run(name);
  return (db.prepare(`SELECT id FROM enum_publishers WHERE name = ?`).get(name) as { id: number }).id;
}

/** Save authors/genres/tags junction rows for a book */
function saveBookRelations(
  db: any,
  bookId: number,
  book: { authors?: string[]; genres?: string[]; tags?: string[] }
) {
  if (book.authors && book.authors.length > 0) {
    const stmt = db.prepare(`INSERT OR IGNORE INTO book_authors (book_id, author_id, position) VALUES (?, ?, ?)`);
    for (let i = 0; i < book.authors.length; i++) {
      if (!book.authors[i]) continue;
      stmt.run(bookId, getOrCreateAuthorId(db, book.authors[i]), i);
    }
  }
  if (book.genres && book.genres.length > 0) {
    const stmt = db.prepare(`INSERT OR IGNORE INTO book_genres (book_id, genre_id) VALUES (?, ?)`);
    for (const g of book.genres) {
      if (!g) continue;
      stmt.run(bookId, getOrCreateGenreId(db, g));
    }
  }
  if (book.tags && book.tags.length > 0) {
    const stmt = db.prepare(`INSERT OR IGNORE INTO book_tags (book_id, tag_id) VALUES (?, ?)`);
    for (const t of book.tags) {
      if (!t) continue;
      stmt.run(bookId, getOrCreateTagId(db, t));
    }
  }
}

/** Delete all junction rows for a book (before re-saving) */
function clearBookRelations(db: any, bookId: number) {
  db.prepare(`DELETE FROM book_authors WHERE book_id = ?`).run(bookId);
  db.prepare(`DELETE FROM book_genres WHERE book_id = ?`).run(bookId);
  db.prepare(`DELETE FROM book_tags WHERE book_id = ?`).run(bookId);
  // book_series is handled separately in the seriesChanged block
}

export const bookService = {
  mapRow: mapBook,

  findAll(
    options: {
      q?: string;
      page?: number;
      limit?: number;
      includeDeleted?: boolean;
      genres?: string[];
      authors?: string[];
      series?: string[];
      tags?: string[];
      sortBy?: 'year' | 'year_asc' | 'newest' | 'oldest' | 'title' | 'title_desc' | 'author' | 'author_desc' | 'dateAdded' | 'dateAdded_asc';
      libraryId?: number;
      userId?: number;
    } = {}
  ): { books: Book[]; total: number } {
    const db = getDb();
    const {
      q = '',
      page = 1,
      limit = 48,
      includeDeleted = false,
      genres = [],
      authors = [],
      series = [],
      tags = [],
      sortBy = 'year',
      libraryId,
      userId,
    } = options;
    const offset = (page - 1) * limit;
    const deletedFilter = includeDeleted ? '' : 'AND b.deleted_at IS NULL';

    const conditions: string[] = [`1=1 ${deletedFilter}`];
    const params: any[] = [];

    if (libraryId != null) {
      conditions.push(`b.library_id = ?`);
      params.push(libraryId);
    }

    // Full-text search via FTS5
    if (q) {
      // Escape FTS5 special chars, normalize ё→е, use prefix matching
      const ftsQuery = normalizeYo(q.replace(/['"*(),:;!?@#$%^&{}[\]\\/<>~`+=-]/g, '').trim());
      if (ftsQuery) {
        conditions.push(`b.id IN (SELECT rowid FROM books_fts WHERE books_fts MATCH ?)`);
        params.push(ftsQuery.split(/\s+/).map(w => `${w}*`).join(' '));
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

    // SQLite: NULL < any value → ASC puts NULLs first, DESC puts NULLs last.
    // For year ASC we add CASE to push NULLs to the end.
    let orderBy = 'b.year DESC';
    switch (sortBy) {
      case 'newest':        orderBy = 'b.year DESC'; break;
      case 'year_asc':
      case 'oldest':        orderBy = 'CASE WHEN b.year IS NULL THEN 1 ELSE 0 END, b.year ASC'; break;
      case 'title':         orderBy = 'b.title_sort ASC'; break;
      case 'title_desc':    orderBy = 'b.title_sort DESC'; break;
      case 'author':        orderBy = 'b.author_sort ASC, b.title_sort ASC'; break;
      case 'author_desc':   orderBy = 'b.author_sort DESC, b.title_sort DESC'; break;
      case 'dateAdded':     orderBy = 'b.date_added DESC'; break;
      case 'dateAdded_asc': orderBy = 'b.date_added ASC'; break;
    }

    const whereClause = conditions.join(' AND ');
    const selectSubqueries = userId != null
      ? `${RELATION_SUBQUERIES}
  ,(SELECT status FROM user_reading_list url WHERE url.user_id = ? AND url.book_id = b.id) AS _reading_list_status`
      : RELATION_SUBQUERIES;
    const selectParams = userId != null ? [userId] : [];

    const countKey = JSON.stringify({ w: whereClause, p: params });
    const cachedCount = _countCache.get(countKey);
    const now = Date.now();
    const total = (cachedCount && now - cachedCount.ts < COUNT_CACHE_TTL)
      ? cachedCount.count
      : (() => {
          const count = (db.prepare(`SELECT COUNT(*) as count FROM books b WHERE ${whereClause}`).get(...params) as { count: number }).count;
          _countCache.set(countKey, { count, ts: now });
          return count;
        })();

    // For pages near the end, reverse sort direction and use small offset from the other end.
    // This avoids scanning hundreds of thousands of index entries for large OFFSETs.
    let effectiveOffset = offset;
    let effectiveOrder = orderBy;

    if (offset > total / 2) {
      effectiveOffset = Math.max(0, total - offset - limit);
      const effectiveLimit = Math.min(limit, total - offset); // may be fewer rows on last page
      // Flip ASC↔DESC
      effectiveOrder = orderBy.replace(/\bASC\b/g, '__DESC__').replace(/\bDESC\b/g, 'ASC').replace(/__DESC__/g, 'DESC');

      const innerWhere = whereClause.replace(/\bb\./g, 'b2.');
      const innerOrder = effectiveOrder.replace(/\bb\./g, 'b2.');
      const rows = db.prepare(`
        SELECT ${LIST_BOOK_COLUMNS} ${selectSubqueries} FROM books b
        WHERE b.id IN (
          SELECT b2.id FROM books b2 WHERE ${innerWhere}
          ORDER BY ${innerOrder} LIMIT ? OFFSET ?
        )
        ORDER BY ${orderBy}
      `).all(...selectParams, ...params, effectiveLimit, effectiveOffset).map(mapBook) as Book[];

      return { books: rows, total };
    }

    // Deferred join: first select only IDs using the covering index (fast even with large OFFSET),
    // then fetch full data + subqueries only for the resulting page of rows.
    const innerWhere = whereClause.replace(/\bb\./g, 'b2.');
    const innerOrder = orderBy.replace(/\bb\./g, 'b2.');
    const books = db.prepare(`
      SELECT ${LIST_BOOK_COLUMNS} ${selectSubqueries} FROM books b
      WHERE b.id IN (
        SELECT b2.id FROM books b2 WHERE ${innerWhere}
        ORDER BY ${innerOrder} LIMIT ? OFFSET ?
      )
      ORDER BY ${orderBy}
    `).all(...selectParams, ...params, limit, offset).map(mapBook) as Book[];

    return { books, total };
  },

  findById(id: number): Book | undefined {
    const db = getDb();
    return mapBook(db.prepare(
      `SELECT b.* ${RELATION_SUBQUERIES} FROM books b WHERE b.id = ? AND b.deleted_at IS NULL`
    ).get(id));
  },

  /** Find book by MD5 hash of any of its files */
  findByMd5(md5: string): Book | undefined {
    const db = getDb();
    return mapBook(db.prepare(`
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
    return mapBook(db.prepare(`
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

  create(book: Omit<Book, 'id' | 'createdAt' | 'updatedAt'>): Book {
    const db = getDb();
    const now = Math.floor(Date.now() / 1000);

    // Resolve FK IDs
    const languageId = book.language ? getOrCreateLanguageId(db, book.language) : null;
    const publisherId = book.publisher ? getOrCreatePublisherId(db, book.publisher) : null;

    const result = db.prepare(`
      INSERT INTO books (
        title, author,
        title_sort, author_sort,
        publisher_id, description, subjects,
        date_added, cover_path, pages,
        isbn, year, rating, rating_count, age_restriction,
        data_quality, primary_source_id,
        language_id, library_id,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      book.year || null,
      book.rating || null,
      book.ratingCount || null,
      book.ageRestriction || null,
      book.dataQuality || 0,
      book.primarySourceId || null,
      languageId,
      (book as any).libraryId || null,
      now,
      now,
    );

    const bookId = result.lastInsertRowid as number;

    // Assign to library if provided
    if (book.libraryId != null) {
      db.prepare(`
        INSERT OR IGNORE INTO book_library_memberships (book_id, library_id) VALUES (?, ?)
      `).run(bookId, book.libraryId);
    }

    // Save series via junction table
    const seriesList = book.seriesList?.length
      ? book.seriesList
      : book.series ? [{ name: book.series, index: book.seriesIndex, position: 1 }] : [];
    if (seriesList.length > 0) {
      const stmtSeries = db.prepare(
        `INSERT OR IGNORE INTO book_series (book_id, series_id, series_index, position) VALUES (?, ?, ?, ?)`
      );
      for (const s of seriesList) {
        if (!s.name) continue;
        stmtSeries.run(bookId, getOrCreateSeriesId(db, s.name), s.index ?? null, s.position);
      }
    }

    // Save junction table relations
    saveBookRelations(db, bookId, book);

    // Update FTS index (normalize ё→е for consistent search)
    db.prepare(`
      INSERT INTO books_fts (rowid, title, author_text, series_text)
      VALUES (?, ?, ?, ?)
    `).run(bookId, normalizeYo(book.title), normalizeYo(book.author || ''), normalizeYo(book.series || ''));

    invalidateFiltersCache();

    return {
      ...book,
      id: bookId,
      dateAdded: book.dateAdded || now,
      createdAt: now,
      updatedAt: now,
    };
  },

  update(id: number, updates: Partial<Book>): Book | null {
    const db = getDb();
    const existing = this.findById(id);
    if (!existing) return null;

    // Only scalar columns that live on the books table
    // libraryId is NOT here — use moveBookToLibrary() or addBookToLibrary() instead
    // series/seriesIndex/seriesList are NOT here — handled via book_series junction below
    const fieldToColumn: Record<string, string> = {
      title: 'title',
      author: 'author',
      description: 'description',
      subjects: 'subjects',
      dateAdded: 'date_added',
      coverPath: 'cover_path',
      pages: 'pages',
      isbn: 'isbn',
      year: 'year',
      rating: 'rating',
      ratingCount: 'rating_count',
      ageRestriction: 'age_restriction',
      dataQuality: 'data_quality',
      primarySourceId: 'primary_source_id',
    };

    const fields: string[] = [];
    const values: any[] = [];

    for (const [field, column] of Object.entries(fieldToColumn)) {
      if (field in updates) {
        const value =
          field === 'subjects' && Array.isArray((updates as any)[field])
            ? JSON.stringify((updates as any)[field])
            : (updates as any)[field];
        fields.push(`${column} = ?`);
        values.push(value);
      }
    }

    // Update series via book_series junction
    const seriesChanged = 'series' in updates || 'seriesList' in updates || 'seriesIndex' in updates;
    if (seriesChanged) {
      db.prepare(`DELETE FROM book_series WHERE book_id = ?`).run(id);
      const newSeriesList = (updates as any).seriesList?.length
        ? (updates as any).seriesList
        : updates.series
          ? [{ name: updates.series, index: updates.seriesIndex ?? existing.seriesIndex, position: 1 }]
          : [];
      if (newSeriesList.length > 0) {
        const stmtS = db.prepare(
          `INSERT OR IGNORE INTO book_series (book_id, series_id, series_index, position) VALUES (?, ?, ?, ?)`
        );
        for (const s of newSeriesList) {
          if (!s.name) continue;
          stmtS.run(id, getOrCreateSeriesId(db, s.name), s.index ?? null, s.position);
        }
      }
    }
    // Recalculate sort keys when title/author change
    if ('title' in updates) {
      fields.push('title_sort = ?');
      values.push(naturalSortKey(updates.title));
    }
    if ('author' in updates) {
      fields.push('author_sort = ?');
      values.push(naturalSortKey(updates.author));
    }
    if ('language' in updates) {
      const languageId = updates.language ? getOrCreateLanguageId(db, updates.language) : null;
      fields.push('language_id = ?');
      values.push(languageId);
    }
    if ('publisher' in updates) {
      const publisherId = updates.publisher ? getOrCreatePublisherId(db, updates.publisher) : null;
      fields.push('publisher_id = ?');
      values.push(publisherId);
    }

    if (fields.length === 0 && !seriesChanged && !('authors' in updates) && !('genres' in updates) && !('tags' in updates)) {
      return existing;
    }

    if (fields.length > 0) {
      fields.push('updated_at = unixepoch()');
      values.push(id);
      db.prepare(`UPDATE books SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    }

    // Update junction tables if authors/genres/tags changed
    if ('authors' in updates || 'genres' in updates || 'tags' in updates) {
      clearBookRelations(db, id);
      const merged = {
        authors: updates.authors ?? existing.authors,
        genres: updates.genres ?? existing.genres,
        tags: updates.tags ?? existing.tags,
      };
      saveBookRelations(db, id, merged);
    }

    // Update FTS if title/author/series changed (normalize ё→е)
    if ('title' in updates || 'author' in updates || seriesChanged) {
      const updated = this.findById(id);
      if (updated) {
        db.prepare(`INSERT OR REPLACE INTO books_fts (rowid, title, author_text, series_text) VALUES (?, ?, ?, ?)`)
          .run(id, normalizeYo(updated.title), normalizeYo(updated.author || ''), normalizeYo(updated.series || ''));
      }
    }

    invalidateFiltersCache();
    return this.findById(id) ?? null;
  },

  delete(id: number, hard = false): boolean {
    const db = getDb();
    invalidateFiltersCache();
    if (hard) {
      // FTS cleanup
      db.prepare(`INSERT INTO books_fts (books_fts, rowid, title, author_text, series_text) VALUES ('delete', ?, '', '', '')`).run(id);
      clearBookRelations(db, id);
      // Clean up files and source links
      db.prepare(`DELETE FROM book_files WHERE book_id = ?`).run(id);
      db.prepare(`DELETE FROM book_source_inpx WHERE book_id = ?`).run(id);
      db.prepare(`DELETE FROM book_source_flib WHERE book_id = ?`).run(id);
      db.prepare(`DELETE FROM book_source_libgen WHERE book_id = ?`).run(id);
      db.prepare(`DELETE FROM book_source_catalog WHERE book_id = ?`).run(id);
      return db.prepare(`DELETE FROM books WHERE id = ?`).run(id).changes > 0;
    }
    return db.prepare(
      `UPDATE books SET deleted_at = unixepoch() WHERE id = ?`
    ).run(id).changes > 0;
  },

  restore(id: number): boolean {
    const db = getDb();
    invalidateFiltersCache();
    return db.prepare(`UPDATE books SET deleted_at = NULL WHERE id = ?`).run(id).changes > 0;
  },

  getBookCategoryIds(bookId: number): number[] {
    const db = getDb();
    return (db.prepare(
      `SELECT category_id FROM books_to_categories WHERE book_id = ?`
    ).all(bookId) as { category_id: number }[]).map((row) => row.category_id);
  },

  replaceBookCategories(bookId: number, categoryIds: number[]): void {
    const db = getDb();
    db.transaction(() => {
      db.prepare(`DELETE FROM books_to_categories WHERE book_id = ?`).run(bookId);
      for (const categoryId of categoryIds) {
        db.prepare(`INSERT OR IGNORE INTO books_to_categories (book_id, category_id) VALUES (?, ?)`)
          .run(bookId, categoryId);
      }
    })();
    invalidateFiltersCache();
  },

  /** All filters in a single call — one books scan feeds all four result sets */
  getFiltersMeta(libraryId?: number): {
    genres: string[]; genreGroups: { group: string; genres: string[] }[];
    authorCount: number; seriesCount: number; tagCount: number;
  } {
    // In-memory cache (survives within same module instance)
    const cacheKey = `meta:${libraryId}`;
    const cached = _filtersCache.get(cacheKey as any);
    if (cached && Date.now() - cached.ts < FILTERS_CACHE_TTL) {
      return cached.data;
    }

    const db = getDb();

    // Try DB-level pre-computed cache (survives module reloads, instant read)
    if (libraryId != null) {
      const row = db.prepare(`
        SELECT genres_json, genre_groups_json, author_count, series_count, tag_count
        FROM library_filter_cache WHERE library_id = ? AND computed_at > 0
      `).get(libraryId) as { genres_json: string; genre_groups_json: string | null; author_count: number; series_count: number; tag_count: number } | undefined;
      if (row) {
        const genres = JSON.parse(row.genres_json);
        const genreGroups = row.genre_groups_json
          ? JSON.parse(row.genre_groups_json)
          : [{ group: 'Прочее', genres }];
        const result = {
          genres,
          genreGroups,
          authorCount: row.author_count,
          seriesCount: row.series_count,
          tagCount: row.tag_count,
        };
        _filtersCache.set(cacheKey as any, { data: result, ts: Date.now() });
        return result;
      }
    }

    // Cache miss — compute live (slow but only once, then stored in DB)
    const result = this._computeFiltersMeta(db, libraryId);
    _filtersCache.set(cacheKey as any, { data: result, ts: Date.now() });

    // Store in DB cache for future module reloads
    if (libraryId != null) {
      db.prepare(`
        INSERT OR REPLACE INTO library_filter_cache
          (library_id, genres_json, genre_groups_json, author_count, series_count, tag_count, book_count, computed_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, unixepoch())
      `).run(
        libraryId,
        JSON.stringify(result.genres),
        JSON.stringify(result.genreGroups),
        result.authorCount, result.seriesCount, result.tagCount,
      );
    }

    return result;
  },

  /** Heavy computation — used only on cache miss */
  _computeFiltersMeta(db: any, libraryId?: number): {
    genres: string[]; genreGroups: { group: string; genres: string[] }[];
    authorCount: number; seriesCount: number; tagCount: number;
  } {
    if (libraryId != null) {
      db.exec(`DROP TABLE IF EXISTS _tmp_lib_books`);
      db.prepare(`
        CREATE TEMP TABLE _tmp_lib_books AS
        SELECT b.id FROM books b
        WHERE b.library_id = ? AND b.deleted_at IS NULL
      `).run(libraryId);
      db.exec(`CREATE INDEX _tmp_lib_books_idx ON _tmp_lib_books(id)`);
    }

    const bookFilter = libraryId != null
      ? `WHERE bg.book_id IN (SELECT id FROM _tmp_lib_books)`
      : `INNER JOIN books b ON b.id = bg.book_id WHERE b.deleted_at IS NULL`;

    const genreRows = (db.prepare(`
      SELECT eg.name, eg.group_name FROM enum_genres eg
      WHERE eg.id IN (
        SELECT DISTINCT bg.genre_id FROM book_genres bg ${bookFilter}
      ) ORDER BY eg.name
    `).all() as { name: string; group_name: string | null }[]);

    const genres = genreRows.map(r => r.name);

    // Build grouped genres from DB group_name
    const groupMap = new Map<string, string[]>();
    for (const r of genreRows) {
      const group = r.group_name || 'Прочее';
      if (!groupMap.has(group)) groupMap.set(group, []);
      groupMap.get(group)!.push(r.name);
    }
    const genreGroups = Array.from(groupMap.entries())
      .map(([group, genres]) => ({ group, genres: genres.sort() }))
      .sort((a, b) => a.group.localeCompare(b.group));

    const authorFilter = libraryId != null
      ? `WHERE ba.book_id IN (SELECT id FROM _tmp_lib_books)`
      : `INNER JOIN books b ON b.id = ba.book_id WHERE b.deleted_at IS NULL`;

    const authorCount = (db.prepare(`
      SELECT COUNT(DISTINCT ba.author_id) as c FROM book_authors ba ${authorFilter}
    `).get() as { c: number }).c;

    let seriesCount: number;
    let tagCount: number;
    if (libraryId != null) {
      seriesCount = (db.prepare(`
        SELECT COUNT(DISTINCT bs.series_id) as c FROM book_series bs
        WHERE bs.book_id IN (SELECT id FROM _tmp_lib_books)
      `).get() as { c: number }).c;

      tagCount = (db.prepare(`
        SELECT COUNT(DISTINCT bt.tag_id) as c FROM book_tags bt
        WHERE bt.book_id IN (SELECT id FROM _tmp_lib_books)
      `).get() as { c: number }).c;

      db.exec(`DROP TABLE IF EXISTS _tmp_lib_books`);
    } else {
      seriesCount = (db.prepare(`
        SELECT COUNT(DISTINCT bs.series_id) as c FROM book_series bs
        JOIN books b ON b.id = bs.book_id WHERE b.deleted_at IS NULL
      `).get() as { c: number }).c;

      tagCount = (db.prepare(`
        SELECT COUNT(DISTINCT bt.tag_id) as c FROM book_tags bt
        INNER JOIN books b ON b.id = bt.book_id WHERE b.deleted_at IS NULL
      `).get() as { c: number }).c;
    }

    return { genres, genreGroups, authorCount, seriesCount, tagCount };
  },

  /** Recompute filter cache for all libraries (call after import) */
  recomputeFilterCache(): void {
    const db = getDb();
    const libs = db.prepare(`SELECT id FROM libraries`).all() as { id: number }[];
    console.log(`[FilterCache] recomputing for ${libs.length} libraries...`);
    const t0 = Date.now();

    for (const lib of libs) {
      const result = this._computeFiltersMeta(db, lib.id);
      const bookCount = (db.prepare(`
        SELECT COUNT(*) as c FROM books b
        WHERE b.library_id = ? AND b.deleted_at IS NULL
      `).get(lib.id) as { c: number }).c;
      db.prepare(`
        INSERT OR REPLACE INTO library_filter_cache
          (library_id, genres_json, genre_groups_json, author_count, series_count, tag_count, book_count, computed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, unixepoch())
      `).run(
        lib.id,
        JSON.stringify(result.genres),
        JSON.stringify(result.genreGroups),
        result.authorCount, result.seriesCount, result.tagCount, bookCount,
      );
    }

    // Invalidate in-memory cache so next request picks up fresh DB values
    _filtersCache.clear();
    console.log(`[FilterCache] done in ${Date.now() - t0}ms`);
  },

  searchFilters(type: 'authors' | 'series' | 'tags', query: string, libraryId?: number, limit = 50): string[] {
    const db = getDb();
    const libCond = libraryId != null
      ? 'AND b.library_id = ?'
      : '';
    const params: any[] = [];

    if (type === 'authors') {
      params.push(`%${query}%`);
      if (libraryId != null) params.push(libraryId);
      return (db.prepare(`
        SELECT ea.name FROM enum_authors ea
        WHERE ea.name LIKE ? AND ea.id IN (
          SELECT DISTINCT ba.author_id FROM book_authors ba
          INNER JOIN books b ON b.id = ba.book_id
          WHERE b.deleted_at IS NULL ${libCond}
        ) ORDER BY ea.name LIMIT ?
      `).all(...params, limit) as { name: string }[]).map(r => r.name);
    }

    if (type === 'series') {
      params.push(`%${query}%`);
      if (libraryId != null) params.push(libraryId);
      return (db.prepare(`
        SELECT es.name FROM enum_series es
        WHERE es.name LIKE ? AND es.id IN (
          SELECT DISTINCT bs.series_id FROM book_series bs
          INNER JOIN books b ON b.id = bs.book_id
          WHERE b.deleted_at IS NULL ${libCond}
        ) ORDER BY es.name LIMIT ?
      `).all(...params, limit) as { name: string }[]).map(r => r.name);
    }

    // tags (via junction table)
    params.push(`%${query}%`);
    if (libraryId != null) params.push(libraryId);
    return (db.prepare(`
      SELECT et.name FROM enum_tags et
      WHERE et.name LIKE ? AND et.id IN (
        SELECT DISTINCT bt.tag_id FROM book_tags bt
        INNER JOIN books b ON b.id = bt.book_id
        WHERE b.deleted_at IS NULL ${libCond}
      ) ORDER BY et.name LIMIT ?
    `).all(...params, limit) as { name: string }[]).map(r => r.name);
  },

  // ─── Library membership helpers ───────────────────────────────────────────

  /** Move a book to a different library (replaces all current memberships). */
  moveBookToLibrary(bookId: number, libraryId: number): void {
    const db = getDb();
    db.transaction(() => {
      db.prepare(`UPDATE books SET library_id = ? WHERE id = ?`).run(libraryId, bookId);
      db.prepare(`DELETE FROM book_library_memberships WHERE book_id = ?`).run(bookId);
      db.prepare(`INSERT INTO book_library_memberships (book_id, library_id) VALUES (?, ?)`).run(bookId, libraryId);
    })();
    invalidateFiltersCache();
  },

  /** Add a book to an additional library without removing existing memberships. */
  addBookToLibrary(bookId: number, libraryId: number): void {
    const db = getDb();
    db.prepare(`INSERT OR IGNORE INTO book_library_memberships (book_id, library_id) VALUES (?, ?)`).run(bookId, libraryId);
    invalidateFiltersCache();
  },

  /** Remove a book from a specific library. */
  removeBookFromLibrary(bookId: number, libraryId: number): void {
    const db = getDb();
    db.prepare(`DELETE FROM book_library_memberships WHERE book_id = ? AND library_id = ?`).run(bookId, libraryId);
    invalidateFiltersCache();
  },

  /** Get all library IDs a book belongs to. */
  getBookLibraries(bookId: number): number[] {
    const db = getDb();
    return (db.prepare(
      `SELECT library_id FROM book_library_memberships WHERE book_id = ? ORDER BY added_at`
    ).all(bookId) as { library_id: number }[]).map(r => r.library_id);
  },
};
