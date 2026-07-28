// ─── Prepared statements ─────────────────────────────────────────────────────

export function createStatements(db: any) {
  return {
    insertBook: db.prepare(`
      INSERT INTO books (
        title, author, title_sort, author_sort,
        year, description, isbn, isbn_key,
        language_id, publisher_id, pages,
        rating, rating_count, rating_source_id, rating_is_manual, rating_origin, rating_source_key,
        age_restriction, cover_path,
        data_quality, primary_source_id, date_added, subjects,
        library_id,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, unixepoch(), unixepoch())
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
    selectBookSeriesLink: db.prepare(
      `SELECT position FROM book_series WHERE book_id = ? AND series_id = ?`
    ),
    shiftBookSeriesPositions: db.prepare(
      `UPDATE book_series SET position = position + 1 WHERE book_id = ?`
    ),
    upsertPeriodicalSeriesLink: db.prepare(`
      INSERT INTO book_series (book_id, series_id, series_index, position)
      VALUES (?, ?, ?, 1)
      ON CONFLICT(book_id, series_id) DO UPDATE SET
        series_index = excluded.series_index,
        position = MIN(book_series.position, excluded.position)
    `),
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
      INSERT OR IGNORE INTO book_files (book_id, source_id, format, file_path, file_size, md5, file_mtime, is_primary, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, unixepoch())
    `),
    insertSourceInpx: db.prepare(`
      INSERT INTO book_source_inpx (
        book_id, source_id, lib_id, folder, filename, inside_no, rate, record_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(book_id, source_id) DO UPDATE SET
        lib_id = excluded.lib_id,
        folder = excluded.folder,
        filename = excluded.filename,
        inside_no = excluded.inside_no,
        rate = excluded.rate,
        record_hash = excluded.record_hash
    `),
    insertSourceInpxRecord: db.prepare(`
      INSERT INTO book_source_inpx_records (
        book_id, source_id, lib_id, folder, filename, extension,
        inside_no, rate, record_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_id, folder, filename, extension) DO UPDATE SET
        book_id = excluded.book_id,
        lib_id = excluded.lib_id,
        inside_no = excluded.inside_no,
        rate = excluded.rate,
        record_hash = excluded.record_hash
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
      INSERT INTO book_source_catalog (book_id, source_id, catalog_id, match_score, match_method, cover_filename)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_id, catalog_id) DO UPDATE SET
        book_id = excluded.book_id,
        match_score = COALESCE(excluded.match_score, book_source_catalog.match_score),
        match_method = COALESCE(excluded.match_method, book_source_catalog.match_method),
        cover_filename = COALESCE(book_source_catalog.cover_filename, excluded.cover_filename)
    `),
    upsertFileIdentity: db.prepare(`
      INSERT INTO book_file_identities (
        source_id, file_path, storage_key, relative_path_key, book_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, unixepoch(), unixepoch())
      ON CONFLICT(source_id, file_path) DO UPDATE SET
        storage_key = excluded.storage_key,
        relative_path_key = excluded.relative_path_key,
        book_id = excluded.book_id,
        updated_at = unixepoch()
    `),
    insertSourceFilesystem: db.prepare(`
      INSERT OR IGNORE INTO book_source_filesystem (book_id, source_id, cover_filename)
      VALUES (?, ?, ?)
    `),
    upsertSourceFilesystemGroup: db.prepare(`
      INSERT INTO book_source_filesystem_groups (
        source_id, work_key, book_id, representative_path, created_at, updated_at
      ) VALUES (?, ?, ?, ?, unixepoch(), unixepoch())
      ON CONFLICT(source_id, work_key) DO UPDATE SET
        representative_path = CASE
          WHEN book_source_filesystem_groups.book_id = excluded.book_id
            THEN excluded.representative_path
          ELSE book_source_filesystem_groups.representative_path
        END,
        updated_at = unixepoch()
    `),
    upsertFileMetadata: db.prepare(`
      INSERT INTO book_file_metadata (
        source_id, file_path, book_id, extractor,
        observed_title, resolved_title, observed_authors, observed_year,
        technical_date, observed_isbn, observed_language, observed_publisher,
        observed_description, observed_series, observed_pages,
        field_provenance, observed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, unixepoch())
      ON CONFLICT(source_id, file_path) DO UPDATE SET
        book_id = excluded.book_id,
        extractor = excluded.extractor,
        observed_title = excluded.observed_title,
        resolved_title = excluded.resolved_title,
        observed_authors = excluded.observed_authors,
        observed_year = excluded.observed_year,
        technical_date = excluded.technical_date,
        observed_isbn = excluded.observed_isbn,
        observed_language = excluded.observed_language,
        observed_publisher = excluded.observed_publisher,
        observed_description = excluded.observed_description,
        observed_series = excluded.observed_series,
        observed_pages = excluded.observed_pages,
        field_provenance = excluded.field_provenance,
        observed_at = unixepoch()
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
        isbn         = CASE WHEN isbn IS NULL OR isbn = '' THEN @isbn ELSE isbn END,
        isbn_key     = CASE WHEN isbn IS NULL OR isbn = '' THEN @isbn_key ELSE isbn_key END,
        rating       = CASE WHEN (rating IS NULL OR rating = 0) AND (rating_source_key IS NULL OR rating_source_key = @rating_source_key) THEN @rating ELSE rating END,
        rating_count = CASE WHEN rating_count IS NULL AND (rating_source_key IS NULL OR rating_source_key = @rating_source_key) THEN @rating_count ELSE rating_count END,
        rating_source_id = CASE WHEN (rating IS NULL OR rating = 0) AND (rating_source_key IS NULL OR rating_source_key = @rating_source_key) THEN @rating_source_id ELSE rating_source_id END,
        rating_origin = CASE WHEN (rating IS NULL OR rating = 0) AND @rating IS NOT NULL AND (rating_source_key IS NULL OR rating_source_key = @rating_source_key) THEN @rating_origin ELSE rating_origin END,
        rating_source_key = CASE WHEN (rating IS NULL OR rating = 0) AND @rating IS NOT NULL AND (rating_source_key IS NULL OR rating_source_key = @rating_source_key) THEN @rating_source_key ELSE rating_source_key END,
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
        isbn         = CASE WHEN isbn IS NULL OR isbn = '' THEN @isbn ELSE isbn END,
        isbn_key     = CASE WHEN isbn IS NULL OR isbn = '' THEN @isbn_key ELSE isbn_key END,
        rating       = CASE WHEN (rating IS NULL OR rating = 0) AND (rating_source_key IS NULL OR rating_source_key = @rating_source_key) THEN @rating ELSE rating END,
        rating_count = CASE WHEN rating_count IS NULL AND (rating_source_key IS NULL OR rating_source_key = @rating_source_key) THEN @rating_count ELSE rating_count END,
        rating_source_id = CASE WHEN (rating IS NULL OR rating = 0) AND (rating_source_key IS NULL OR rating_source_key = @rating_source_key) THEN @rating_source_id ELSE rating_source_id END,
        rating_origin = CASE WHEN (rating IS NULL OR rating = 0) AND @rating IS NOT NULL AND (rating_source_key IS NULL OR rating_source_key = @rating_source_key) THEN @rating_origin ELSE rating_origin END,
        rating_source_key = CASE WHEN (rating IS NULL OR rating = 0) AND @rating IS NOT NULL AND (rating_source_key IS NULL OR rating_source_key = @rating_source_key) THEN @rating_source_key ELSE rating_source_key END,
        pages        = CASE WHEN (pages IS NULL OR pages = 0) THEN @pages ELSE pages END,
        publisher_id = CASE WHEN publisher_id IS NULL THEN @publisher_id ELSE publisher_id END,
        language_id  = CASE WHEN language_id IS NULL THEN @language_id ELSE language_id END,
        data_quality = MAX(data_quality, @data_quality),
        updated_at   = unixepoch()
      WHERE id = @id
    `),
    findPrimaryFileFormat: db.prepare(`
      SELECT format FROM book_files WHERE book_id = ? AND is_primary = 1 LIMIT 1
    `),
    clearPrimaryFiles: db.prepare(`
      UPDATE book_files SET is_primary = 0 WHERE book_id = ?
    `),
    selectBookFiles: db.prepare(`
      SELECT id, format FROM book_files WHERE book_id = ? ORDER BY id
    `),
    setPrimaryFile: db.prepare(`
      UPDATE book_files SET is_primary = CASE WHEN id = ? THEN 1 ELSE 0 END WHERE book_id = ?
    `),
    selectBookDescription: db.prepare(`
      SELECT description FROM books WHERE id = ?
    `),
    clearBookDescription: db.prepare(`
      UPDATE books SET description = NULL WHERE id = ?
    `),
    selectBookAuthors: db.prepare(`
      SELECT ea.name, ba.position
      FROM book_authors ba
      JOIN enum_authors ea ON ea.id = ba.author_id
      WHERE ba.book_id = ?
      ORDER BY ba.position, ea.id
    `),
    selectBookSeriesNames: db.prepare(`
      SELECT es.name
      FROM book_series bs
      JOIN enum_series es ON es.id = bs.series_id
      WHERE bs.book_id = ?
      ORDER BY bs.position, es.id
    `),
    fillBlankBookAuthor: db.prepare(`
      UPDATE books
      SET author = ?, author_sort = ?, updated_at = unixepoch()
      WHERE id = ? AND (author IS NULL OR author = '')
    `),
    selectBookLibrary: db.prepare(`
      SELECT library_id FROM books WHERE id = ?
    `),
    updateBookLibrary: db.prepare(`
      UPDATE books SET library_id = ?, updated_at = unixepoch() WHERE id = ?
    `),
    selectStoredMetadataQuality: db.prepare(`
      SELECT
        title, author, description, year, isbn, cover_path,
        publisher_id, pages, language_id, rating, rating_count,
        rating_source_id, rating_is_manual, rating_origin, rating_source_key,
        data_quality, library_id,
        EXISTS(SELECT 1 FROM book_series WHERE book_id = books.id) AS has_series
      FROM books
      WHERE id = ?
    `),
    syncExactInpxRating: db.prepare(`
      UPDATE books
      SET rating = @rating,
          rating_count = NULL,
          rating_source_id = CASE WHEN @rating IS NULL THEN NULL ELSE @source_id END,
          rating_origin = CASE WHEN @rating IS NULL THEN NULL ELSE 'inpx' END,
          rating_source_key = @rating_source_key,
          updated_at = unixepoch()
      WHERE id = @id
        AND rating_is_manual = 0
        AND (
          (
            rating_origin = 'inpx'
            AND (rating_source_key IS NULL OR rating_source_key = @rating_source_key)
          )
          OR (rating_origin IN ('import', 'inpx-legacy') AND rating_source_id = @source_id)
          OR (
            rating_origin IS NULL
            AND (rating_source_id IS NULL OR rating_source_id = @source_id)
            AND (rating_source_key IS NULL OR rating_source_key = @rating_source_key)
          )
        )
        AND (
          rating IS NOT @rating
          OR rating_count IS NOT NULL
          OR rating_origin IS NOT CASE WHEN @rating IS NULL THEN NULL ELSE 'inpx' END
          OR rating_source_key IS NOT @rating_source_key
        )
    `),
    updateStoredMetadataQuality: db.prepare(`
      UPDATE books SET data_quality = ? WHERE id = ?
    `),
    touchBookUpdatedAt: db.prepare(`
      UPDATE books SET updated_at = unixepoch() WHERE id = ?
    `),
    selectBookFtsIdentity: db.prepare(`
      SELECT
        b.title,
        COALESCE((
          SELECT GROUP_CONCAT(ordered_authors.name, ' ')
          FROM (
            SELECT ea.name
            FROM book_authors ba
            JOIN enum_authors ea ON ea.id = ba.author_id
            WHERE ba.book_id = b.id
            ORDER BY ba.position, ea.id
          ) AS ordered_authors
        ), b.author, '') AS author_text,
        COALESCE((
          SELECT GROUP_CONCAT(ordered_series.name, ' ')
          FROM (
            SELECT es.name
            FROM book_series bs
            JOIN enum_series es ON es.id = bs.series_id
            WHERE bs.book_id = b.id
            ORDER BY bs.position, es.id
          ) AS ordered_series
        ), '') AS series_text
      FROM books b
      WHERE b.id = ?
    `),
    upsertBookFtsIdentity: db.prepare(`
      INSERT OR REPLACE INTO books_fts (rowid, title, author_text, series_text)
      VALUES (?, ?, ?, ?)
    `),
  };
}

// ─── Multi-row INSERT for junction tables ────────────────────────────────────
// Reduces ~30,000 individual stmt.run() calls per batch to ~60 bulk INSERTs.
// `buf` is a flat array: [bookId, enumId, ...extraCols, bookId, enumId, ...extraCols, ...]
// `cols` is the number of columns per row (2 for genres/tags, 3 for authors).

const JUNCTION_CHUNK = 500; // rows per INSERT statement

// Prepared statements belong to one SQLite connection. A process-wide map can
// accidentally reuse a statement after a database is closed and reopened.
const _junctionStmtCaches = new WeakMap<object, Map<string, any>>();

function getJunctionStatementCache(db: object): Map<string, any> {
  let cache = _junctionStmtCaches.get(db);
  if (!cache) {
    cache = new Map<string, any>();
    _junctionStmtCaches.set(db, cache);
  }
  return cache;
}

export function bulkInsertJunction(db: any, table: string, colsDef: string, buf: number[], cols: number): void {
  if (buf.length === 0) return;
  const statementCache = getJunctionStatementCache(db);
  const placeholder = '(' + '?,'.repeat(cols - 1) + '?)';
  const chunkValues = JUNCTION_CHUNK * cols;

  for (let i = 0; i < buf.length; i += chunkValues) {
    const end = Math.min(i + chunkValues, buf.length);
    const rowCount = (end - i) / cols;

    // Cache key: table + row count (most chunks are JUNCTION_CHUNK, last may differ)
    const cacheKey = `${table}:${rowCount}`;
    let stmt = statementCache.get(cacheKey);
    if (!stmt) {
      const sql = `INSERT OR IGNORE INTO ${table} ${colsDef} VALUES ` +
        (placeholder + ',').repeat(rowCount - 1) + placeholder;
      stmt = db.prepare(sql);
      statementCache.set(cacheKey, stmt);
    }

    stmt.run(...buf.slice(i, end));
  }
}

