// ─── Prepared statements ─────────────────────────────────────────────────────

export function createStatements(db: any) {
  return {
    insertBook: db.prepare(`
      INSERT INTO books (
        title, author, title_sort, author_sort,
        year, description, isbn,
        language_id, publisher_id, pages,
        rating, rating_count, age_restriction, cover_path,
        data_quality, primary_source_id, date_added, subjects,
        library_id,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, unixepoch(), unixepoch())
    `),
    insertMembership: db.prepare(
      `INSERT INTO book_library_memberships (book_id, library_id, is_primary, added_at)
       VALUES (?, ?, 1, unixepoch())
       ON CONFLICT(book_id) DO UPDATE SET
         library_id = excluded.library_id,
         is_primary = 1`
    ),
    insertSeriesLink: db.prepare(
      `INSERT OR IGNORE INTO book_series (book_id, series_id, series_index, position) VALUES (?, ?, ?, ?)`
    ),
    insertAuthorLink: db.prepare(
      `INSERT OR IGNORE INTO book_authors (book_id, author_id, position) VALUES (?, ?, ?)`
    ),
    insertGenreLink: db.prepare(
      `INSERT OR IGNORE INTO book_genres (book_id, genre_id) VALUES (?, ?)`
    ),
    insertTagLink: db.prepare(
      `INSERT OR IGNORE INTO book_tags (book_id, tag_id) VALUES (?, ?)`
    ),
    insertFile: db.prepare(`
      INSERT OR IGNORE INTO book_files (book_id, source_id, format, file_path, file_size, md5, is_primary, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, unixepoch())
    `),
    insertSourceInpx: db.prepare(`
      INSERT OR IGNORE INTO book_source_inpx (book_id, source_id, lib_id, folder, filename, inside_no, rate)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `),
    insertSourceFlib: db.prepare(`
      INSERT OR IGNORE INTO book_source_flib (book_id, source_id, flib_id, avg_rate, rate_count, has_annotation)
      VALUES (?, ?, ?, ?, ?, ?)
    `),
    insertSourceLibgen: db.prepare(`
      INSERT OR IGNORE INTO book_source_libgen (book_id, source_id, libgen_id, libgen_md5, topic_id, dpi, color, searchable)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `),
    insertSourceCatalog: db.prepare(`
      INSERT OR IGNORE INTO book_source_catalog (book_id, source_id, catalog_id, match_score, match_method, cover_filename)
      VALUES (?, ?, ?, ?, ?, ?)
    `),
    insertSourceFilesystem: db.prepare(`
      INSERT OR IGNORE INTO book_source_filesystem (book_id, source_id, cover_filename)
      VALUES (?, ?, ?)
    `),
    insertCategoryLink: db.prepare(
      `INSERT OR IGNORE INTO books_to_categories (book_id, category_id) VALUES (?, ?)`
    ),
    updateCoverPath: db.prepare(`UPDATE books SET cover_path = ? WHERE id = ?`),
    // Merge: fill blank fields from a new source (never overwrite existing non-null values)
    // Uses named params — better-sqlite3 doesn't support reuse of ?N numbered placeholders
    mergeBook: db.prepare(`
      UPDATE books SET
        description  = CASE WHEN (description IS NULL OR description = '') THEN @description ELSE description END,
        cover_path   = CASE WHEN (cover_path IS NULL OR cover_path = '') THEN @cover_path ELSE cover_path END,
        isbn         = CASE WHEN isbn IS NULL THEN @isbn ELSE isbn END,
        rating       = CASE WHEN (rating IS NULL OR rating = 0) THEN @rating ELSE rating END,
        rating_count = CASE WHEN rating_count IS NULL THEN @rating_count ELSE rating_count END,
        pages        = CASE WHEN (pages IS NULL OR pages = 0) THEN @pages ELSE pages END,
        year         = CASE WHEN year IS NULL THEN @year ELSE year END,
        publisher_id = CASE WHEN publisher_id IS NULL THEN @publisher_id ELSE publisher_id END,
        language_id  = CASE WHEN language_id IS NULL THEN @language_id ELSE language_id END,
        data_quality = MAX(data_quality, @data_quality),
        updated_at   = unixepoch()
      WHERE id = @id
    `),
    // Upgrade: overwrite title/author/year when incoming data has higher quality
    mergeBookUpgrade: db.prepare(`
      UPDATE books SET
        title        = @title,
        title_sort   = @title_sort,
        author       = CASE WHEN @author IS NOT NULL AND @author != '' THEN @author ELSE author END,
        author_sort  = CASE WHEN @author_sort IS NOT NULL AND @author_sort != '' THEN @author_sort ELSE author_sort END,
        year         = CASE WHEN @year IS NOT NULL THEN @year ELSE year END,
        description  = CASE WHEN (description IS NULL OR description = '') THEN @description ELSE description END,
        cover_path   = CASE WHEN (cover_path IS NULL OR cover_path = '') THEN @cover_path ELSE cover_path END,
        isbn         = CASE WHEN isbn IS NULL THEN @isbn ELSE isbn END,
        rating       = CASE WHEN (rating IS NULL OR rating = 0) THEN @rating ELSE rating END,
        rating_count = CASE WHEN rating_count IS NULL THEN @rating_count ELSE rating_count END,
        pages        = CASE WHEN (pages IS NULL OR pages = 0) THEN @pages ELSE pages END,
        publisher_id = CASE WHEN publisher_id IS NULL THEN @publisher_id ELSE publisher_id END,
        language_id  = CASE WHEN language_id IS NULL THEN @language_id ELSE language_id END,
        data_quality = MAX(data_quality, @data_quality),
        updated_at   = unixepoch()
      WHERE id = @id
    `),
  };
}

// ─── Multi-row INSERT for junction tables ────────────────────────────────────
// Reduces ~30,000 individual stmt.run() calls per batch to ~60 bulk INSERTs.
// `buf` is a flat array: [bookId, enumId, ...extraCols, bookId, enumId, ...extraCols, ...]
// `cols` is the number of columns per row (2 for genres/tags, 3 for authors).

const JUNCTION_CHUNK = 500; // rows per INSERT statement

// Cache prepared statements for common chunk sizes to avoid re-preparing SQL
const _junctionStmtCache = new Map<string, any>();

export function bulkInsertJunction(db: any, table: string, colsDef: string, buf: number[], cols: number): void {
  if (buf.length === 0) return;
  const placeholder = '(' + '?,'.repeat(cols - 1) + '?)';
  const chunkValues = JUNCTION_CHUNK * cols;

  for (let i = 0; i < buf.length; i += chunkValues) {
    const end = Math.min(i + chunkValues, buf.length);
    const rowCount = (end - i) / cols;

    // Cache key: table + row count (most chunks are JUNCTION_CHUNK, last may differ)
    const cacheKey = `${table}:${rowCount}`;
    let stmt = _junctionStmtCache.get(cacheKey);
    if (!stmt) {
      const sql = `INSERT OR IGNORE INTO ${table} ${colsDef} VALUES ` +
        (placeholder + ',').repeat(rowCount - 1) + placeholder;
      stmt = db.prepare(sql);
      _junctionStmtCache.set(cacheKey, stmt);
    }

    stmt.run(...buf.slice(i, end));
  }
}

