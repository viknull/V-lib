import type { ImportedBook } from '../importers/types';
import {
  isSafeTitleForDedup,
  normalizeIsbn,
  normText,
} from './dedupKeyNormalizer';
import type { DupMatch } from './fastDedup';
import { physicalIdentityKey } from './physicalFileIdentity';
import {
  ensurePeriodicalDetection,
  periodicalIdentityKey,
} from '@/services/periodicals/periodicalDetector';

interface BookMatch {
  bookId: number;
  title: string;
}

interface IndexedBookCandidate extends BookMatch {
  author: string | null;
  isbn?: string | null;
}

function naturalSortKey(value: string): string {
  return value.toLowerCase().replace(/\d+/g, (match) => match.padStart(20, '0'));
}

const TEMP_TABLES = [
  'import_dedup_md5',
  'import_dedup_isbn',
  'import_dedup_titles',
  'import_dedup_filenames',
  'import_dedup_filename_candidates',
];

export function disposeDatabaseDedupTables(db: any): void {
  for (const table of TEMP_TABLES) {
    try { db.exec(`DROP TABLE IF EXISTS ${table}`); } catch {}
  }
}

/**
 * SQLite-backed implementation for very large catalogs.
 *
 * The old implementation held every known identifier and three title maps in
 * JavaScript. This implementation moves normalized lookup keys to SQLite's
 * temporary database (on disk). Only strong identity keys are indexed: file
 * hash, verified ISBN, source identity and title with a known primary author.
 */
export class DatabaseDedup {
  private readonly stmts: Record<string, any>;

  constructor(private readonly db: any) {
    const startedAt = Date.now();

    // The temporary index is intentionally file-backed: it trades a bounded
    // amount of temporary disk for avoiding a multi-gigabyte V8 heap on a
    // million-book catalog. ImportJobRunner restores the prior setting.
    db.pragma('temp_store = FILE');
    this.dropTemporaryTables();
    db.exec(`
      CREATE TEMP TABLE import_dedup_md5 (
        md5_key TEXT NOT NULL,
        book_id INTEGER NOT NULL,
        PRIMARY KEY (md5_key, book_id)
      ) WITHOUT ROWID;

      CREATE TEMP TABLE import_dedup_isbn (
        isbn_key TEXT PRIMARY KEY,
        book_id INTEGER NOT NULL
      ) WITHOUT ROWID;

      CREATE TEMP TABLE import_dedup_titles (
        title_key TEXT NOT NULL,
        author_key TEXT NOT NULL,
        book_id INTEGER NOT NULL,
        PRIMARY KEY (title_key, author_key, book_id)
      ) WITHOUT ROWID;
    `);

    // These SQL functions are registered by getDb() and use the same helpers
    // as the in-memory FastDedup path. They allow SQLite to build the tables
    // without materializing source rows as a JavaScript array.
    db.exec(`
      INSERT INTO import_dedup_md5 (md5_key, book_id)
      SELECT lower(bf.md5), bf.book_id
      FROM book_files bf
      WHERE bf.md5 IS NOT NULL;

      INSERT OR IGNORE INTO import_dedup_isbn (isbn_key, book_id)
      SELECT NORMALIZE_DEDUP_ISBN(isbn), id
      FROM books
      WHERE isbn IS NOT NULL
        AND deleted_at IS NULL
        AND NORMALIZE_DEDUP_ISBN(isbn) IS NOT NULL
      ORDER BY id;

      INSERT INTO import_dedup_titles (title_key, author_key, book_id)
      SELECT NORMALIZE_DEDUP_TEXT(title), NORMALIZE_DEDUP_TEXT(author), id
      FROM books
      WHERE deleted_at IS NULL
        AND title IS NOT NULL
        AND author IS NOT NULL
        AND IS_SAFE_TITLE_FOR_DEDUP(title) = 1
        AND length(NORMALIZE_DEDUP_TEXT(title)) > 1
        AND length(NORMALIZE_DEDUP_TEXT(author)) > 0;
    `);

    this.stmts = {
      findMd5: db.prepare(`
        SELECT d.book_id AS bookId, b.title
        FROM import_dedup_md5 d JOIN books b ON b.id = d.book_id
        WHERE d.md5_key = ?
        LIMIT 1
      `),
      findIsbn: db.prepare(`
        SELECT d.book_id AS bookId, b.title
        FROM import_dedup_isbn d JOIN books b ON b.id = d.book_id
        WHERE d.isbn_key = ?
        LIMIT 1
      `),
      findInpx: db.prepare(`
        WITH matches AS (
          SELECT bsi.book_id AS bookId, b.title
          FROM book_source_inpx_records bsi JOIN books b ON b.id = bsi.book_id
          WHERE bsi.source_id = ?
            AND bsi.folder = ? AND bsi.lib_id = ?
          UNION ALL
          SELECT bsi.book_id AS bookId, b.title
          FROM book_source_inpx bsi JOIN books b ON b.id = bsi.book_id
          WHERE bsi.source_id = ?
            AND IFNULL(bsi.folder, '') = ? AND bsi.lib_id = ?
        )
        SELECT * FROM matches
        LIMIT 1
      `),
      findPhysicalFile: db.prepare(`
        SELECT i.book_id AS bookId, b.title
        FROM book_file_identities i
        JOIN books b ON b.id = i.book_id
        WHERE i.storage_key = ?
          AND i.relative_path_key = ?
          AND b.deleted_at IS NULL
        ORDER BY i.book_id ASC, i.source_id ASC, i.file_path ASC
        LIMIT 1
      `),
      findPeriodicalIssue: db.prepare(`
        SELECT bpi.book_id AS bookId, b.title
        FROM book_periodical_issues bpi
        JOIN periodical_issues pi ON pi.id = bpi.issue_id
        JOIN periodicals p ON p.id = pi.periodical_id
        JOIN books b ON b.id = bpi.book_id
        WHERE p.code = ?
          AND pi.edition_key = ?
          AND pi.issue_key = ?
          AND bpi.status IN ('auto', 'confirmed')
          AND b.deleted_at IS NULL
        ORDER BY bpi.book_id ASC
        LIMIT 1
      `),
      findFilesystemWork: db.prepare(`
        SELECT g.book_id AS bookId, b.title
        FROM book_source_filesystem_groups g
        JOIN books b ON b.id = g.book_id
        WHERE g.source_id = ?
          AND g.work_key = ?
          AND b.deleted_at IS NULL
        LIMIT 1
      `),
      findFlib: db.prepare(`
        SELECT bsf.book_id AS bookId, b.title
        FROM book_source_flib bsf JOIN books b ON b.id = bsf.book_id
        WHERE bsf.flib_id = ?
        LIMIT 1
      `),
      findLibgen: db.prepare(`
        SELECT bsl.book_id AS bookId, b.title
        FROM book_source_libgen bsl JOIN books b ON b.id = bsl.book_id
        WHERE bsl.libgen_id = ?
        LIMIT 1
      `),
      findTitleAuthor: db.prepare(`
        SELECT d.book_id AS bookId, b.title
        FROM import_dedup_titles d JOIN books b ON b.id = d.book_id
        WHERE d.title_key = ? AND d.author_key = ?
        LIMIT 1
      `),
      insertMd5: db.prepare(`
        INSERT OR IGNORE INTO import_dedup_md5 (md5_key, book_id) VALUES (?, ?)
      `),
      insertIsbn: db.prepare(`
        INSERT OR IGNORE INTO import_dedup_isbn (isbn_key, book_id) VALUES (?, ?)
      `),
      insertTitle: db.prepare(`
        INSERT OR IGNORE INTO import_dedup_titles (title_key, author_key, book_id)
        VALUES (?, ?, ?)
      `),
      insertFilesystemWork: db.prepare(`
        INSERT INTO book_source_filesystem_groups (
          source_id, work_key, book_id, representative_path, created_at, updated_at
        ) VALUES (?, ?, ?, ?, unixepoch(), unixepoch())
        ON CONFLICT(source_id, work_key) DO NOTHING
      `),
      upsertPhysicalFile: db.prepare(`
        INSERT INTO book_file_identities (
          source_id, file_path, storage_key, relative_path_key, book_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, unixepoch(), unixepoch())
        ON CONFLICT(source_id, file_path) DO UPDATE SET
          storage_key = excluded.storage_key,
          relative_path_key = excluded.relative_path_key,
          book_id = excluded.book_id,
          updated_at = unixepoch()
      `),
    };

    const counts = db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM import_dedup_md5) AS md5,
        (SELECT COUNT(*) FROM import_dedup_isbn) AS isbn,
        (SELECT COUNT(*) FROM import_dedup_titles) AS titles
    `).get() as { md5: number; isbn: number; titles: number };
    console.log(
      `  FastDedup disk index ready in ${Date.now() - startedAt}ms: ` +
      `${counts.md5} md5, ${counts.isbn} isbn, ${counts.titles} title+author`,
    );
  }

  check(book: ImportedBook, sourceId: number): DupMatch | null {
    const meta = book.sourceMetadata;

    if (meta?.libId) {
      const key = [sourceId, meta.folder || '', meta.libId] as const;
      const hit = this.stmts.findInpx.get(...key, ...key) as BookMatch | undefined;
      if (hit) return { ...hit, reason: 'inpx_lib_id' };
    }

    const physical = meta?.physicalFileIdentity;
    if (physicalIdentityKey(physical)) {
      const hit = this.stmts.findPhysicalFile.get(physical.storageKey, physical.relativePathKey) as BookMatch | undefined;
      if (hit) return { ...hit, reason: 'physical_file_identity' };
    }

    const periodicalKey = periodicalIdentityKey(ensurePeriodicalDetection(book));
    if (periodicalKey) {
      const [code, editionKey, issueKey] = periodicalKey.split('\0');
      const hit = this.stmts.findPeriodicalIssue.get(code, editionKey, issueKey) as BookMatch | undefined;
      if (hit) return { ...hit, reason: 'periodical_issue' };
    }

    if (typeof meta?.filesystemWorkKey === 'string' && meta.filesystemWorkKey) {
      const hit = this.stmts.findFilesystemWork.get(sourceId, meta.filesystemWorkKey) as BookMatch | undefined;
      if (hit) return { ...hit, reason: 'filesystem_work_key' };
    }

    if (book.md5) {
      const hit = this.stmts.findMd5.get(String(book.md5).toLowerCase()) as BookMatch | undefined;
      if (hit) return { ...hit, reason: 'md5' };
    }

    if (book.isbn) {
      const key = normalizeIsbn(book.isbn);
      if (key) {
        const hit = this.stmts.findIsbn.get(key) as BookMatch | undefined;
        if (hit) return { ...hit, reason: 'isbn' };
      }
    }

    if (meta?.flibId) {
      const hit = this.stmts.findFlib.get(String(meta.flibId)) as BookMatch | undefined;
      if (hit) return { ...hit, reason: 'flib_id' };
    }

    if (meta?.libgenId) {
      const hit = this.stmts.findLibgen.get(String(meta.libgenId)) as BookMatch | undefined;
      if (hit) return { ...hit, reason: 'libgen_id' };
    }

    if (!book.title || !isSafeTitleForDedup(book.title)) return null;
    const titleKey = normText(book.title);
    if (titleKey.length <= 1) return null;

    const authorKey = normText(book.authors?.[0] || '');
    if (!authorKey) return null;
    const titleAuthor = this.stmts.findTitleAuthor.get(titleKey, authorKey) as BookMatch | undefined;
    if (titleAuthor) return { ...titleAuthor, reason: 'title_author' };

    return null;
  }

  register(book: ImportedBook, sourceId: number, bookId: number): void {
    const meta = book.sourceMetadata;
    const physical = meta?.physicalFileIdentity;
    if (physicalIdentityKey(physical)) {
      this.stmts.upsertPhysicalFile.run(
        sourceId, book.filePath, physical.storageKey, physical.relativePathKey, bookId,
      );
    }
    if (book.md5) {
      this.stmts.insertMd5.run(String(book.md5).toLowerCase(), bookId);
    }
    if (typeof meta?.filesystemWorkKey === 'string' && meta.filesystemWorkKey) {
      this.stmts.insertFilesystemWork.run(sourceId, meta.filesystemWorkKey, bookId, book.filePath);
    }
    if (book.isbn) {
      const key = normalizeIsbn(book.isbn);
      if (key) this.stmts.insertIsbn.run(key, bookId);
    }

    if (book.title && isSafeTitleForDedup(book.title)) {
      const titleKey = normText(book.title);
      const authorKey = normText(book.authors?.[0] || '');
      if (titleKey.length > 1 && authorKey) {
        this.stmts.insertTitle.run(titleKey, authorKey, bookId);
      }
    }
  }

  dispose(): void {
    this.dropTemporaryTables();
  }

  private dropTemporaryTables(): void {
    disposeDatabaseDedupTables(this.db);
  }
}

/**
 * Low-latency deduplication for small INPX deltas.
 *
 * Unlike DatabaseDedup it does not scan the complete catalog into temporary
 * tables. Existing persistent indexes answer source-identity, file hash and
 * exact natural-sort title/author lookups; candidates are still validated
 * with the canonical normalization policy before being accepted.
 */
export class IndexedDatabaseDedup {
  private readonly stmts: Record<string, any>;

  constructor(private readonly db: any) {
    this.stmts = {
      findInpx: db.prepare(`
        WITH matches AS (
          SELECT bsi.book_id AS bookId, b.title, b.author
          FROM book_source_inpx_records bsi JOIN books b ON b.id = bsi.book_id
          WHERE bsi.source_id = ?
            AND bsi.folder = ? AND bsi.lib_id = ?
          UNION ALL
          SELECT bsi.book_id AS bookId, b.title, b.author
          FROM book_source_inpx bsi JOIN books b ON b.id = bsi.book_id
          WHERE bsi.source_id = ?
            AND IFNULL(bsi.folder, '') = ? AND bsi.lib_id = ?
        )
        SELECT * FROM matches
        LIMIT 1
      `),
      findPhysicalFile: db.prepare(`
        SELECT i.book_id AS bookId, b.title, b.author
        FROM book_file_identities i
        JOIN books b ON b.id = i.book_id
        WHERE i.storage_key = ?
          AND i.relative_path_key = ?
          AND b.deleted_at IS NULL
        ORDER BY i.book_id ASC, i.source_id ASC, i.file_path ASC
        LIMIT 1
      `),
      findPeriodicalIssue: db.prepare(`
        SELECT bpi.book_id AS bookId, b.title, b.author
        FROM book_periodical_issues bpi
        JOIN periodical_issues pi ON pi.id = bpi.issue_id
        JOIN periodicals p ON p.id = pi.periodical_id
        JOIN books b ON b.id = bpi.book_id
        WHERE p.code = ?
          AND pi.edition_key = ?
          AND pi.issue_key = ?
          AND bpi.status IN ('auto', 'confirmed')
          AND b.deleted_at IS NULL
        ORDER BY bpi.book_id ASC
        LIMIT 1
      `),
      findFilesystemWork: db.prepare(`
        SELECT g.book_id AS bookId, b.title, b.author
        FROM book_source_filesystem_groups g
        JOIN books b ON b.id = g.book_id
        WHERE g.source_id = ?
          AND g.work_key = ?
          AND b.deleted_at IS NULL
        LIMIT 1
      `),
      findMd5: db.prepare(`
        SELECT bf.book_id AS bookId, b.title, b.author
        FROM book_files bf
        JOIN books b ON b.id = bf.book_id
        WHERE bf.md5 = ?
        LIMIT 1
      `),
      findIsbn: db.prepare(`
        SELECT id AS bookId, title, author, isbn
        FROM books
        WHERE isbn_key = ? AND deleted_at IS NULL
        LIMIT 8
      `),
      findTitleAuthor: db.prepare(`
        SELECT id AS bookId, title, author
        FROM books
        WHERE author_sort = ?
          AND title_sort = ?
          AND deleted_at IS NULL
        LIMIT 32
      `),
      insertFilesystemWork: db.prepare(`
        INSERT INTO book_source_filesystem_groups (
          source_id, work_key, book_id, representative_path, created_at, updated_at
        ) VALUES (?, ?, ?, ?, unixepoch(), unixepoch())
        ON CONFLICT(source_id, work_key) DO NOTHING
      `),
      upsertPhysicalFile: db.prepare(`
        INSERT INTO book_file_identities (
          source_id, file_path, storage_key, relative_path_key, book_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, unixepoch(), unixepoch())
        ON CONFLICT(source_id, file_path) DO UPDATE SET
          storage_key = excluded.storage_key,
          relative_path_key = excluded.relative_path_key,
          book_id = excluded.book_id,
          updated_at = unixepoch()
      `),
    };
  }

  check(book: ImportedBook, sourceId: number): DupMatch | null {
    const meta = book.sourceMetadata;
    if (meta?.libId) {
      const key = [sourceId, meta.folder || '', meta.libId] as const;
      const hit = this.stmts.findInpx.get(
        ...key,
        ...key,
      ) as IndexedBookCandidate | undefined;
      if (hit) return { bookId: hit.bookId, title: hit.title, reason: 'inpx_lib_id' };
    }

    const physical = meta?.physicalFileIdentity;
    if (physicalIdentityKey(physical)) {
      const hit = this.stmts.findPhysicalFile.get(physical.storageKey, physical.relativePathKey) as IndexedBookCandidate | undefined;
      if (hit) return { bookId: hit.bookId, title: hit.title, reason: 'physical_file_identity' };
    }

    const periodicalKey = periodicalIdentityKey(ensurePeriodicalDetection(book));
    if (periodicalKey) {
      const [code, editionKey, issueKey] = periodicalKey.split('\0');
      const hit = this.stmts.findPeriodicalIssue.get(code, editionKey, issueKey) as IndexedBookCandidate | undefined;
      if (hit) return { bookId: hit.bookId, title: hit.title, reason: 'periodical_issue' };
    }

    if (typeof meta?.filesystemWorkKey === 'string' && meta.filesystemWorkKey) {
      const hit = this.stmts.findFilesystemWork.get(sourceId, meta.filesystemWorkKey) as IndexedBookCandidate | undefined;
      if (hit) return { bookId: hit.bookId, title: hit.title, reason: 'filesystem_work_key' };
    }

    if (book.md5) {
      const hit = this.stmts.findMd5.get(String(book.md5).toLowerCase()) as IndexedBookCandidate | undefined;
      if (hit) return { bookId: hit.bookId, title: hit.title, reason: 'md5' };
    }

    if (book.isbn) {
      const isbnKey = normalizeIsbn(book.isbn);
      if (isbnKey) {
        const candidates = this.stmts.findIsbn.all(isbnKey) as IndexedBookCandidate[];
        const hit = candidates.find((candidate) => normalizeIsbn(candidate.isbn ?? '') === isbnKey);
        if (hit) return { bookId: hit.bookId, title: hit.title, reason: 'isbn' };
      }
    }

    const primaryAuthor = book.authors?.[0] || '';
    if (!book.title || !primaryAuthor || !isSafeTitleForDedup(book.title)) return null;
    const titleKey = normText(book.title);
    const authorKey = normText(primaryAuthor);
    if (titleKey.length <= 1 || !authorKey) return null;

    const candidates = this.stmts.findTitleAuthor.all(
      naturalSortKey(primaryAuthor),
      naturalSortKey(book.title),
    ) as IndexedBookCandidate[];
    const hit = candidates.find((candidate) => (
      normText(candidate.title) === titleKey
      && normText(candidate.author ?? '') === authorKey
    ));
    return hit ? { bookId: hit.bookId, title: hit.title, reason: 'title_author' } : null;
  }

  register(book: ImportedBook, sourceId: number, bookId: number): void {
    const meta = book.sourceMetadata;
    const physical = meta?.physicalFileIdentity;
    if (physicalIdentityKey(physical)) {
      this.stmts.upsertPhysicalFile.run(
        sourceId, book.filePath, physical.storageKey, physical.relativePathKey, bookId,
      );
    }
    if (typeof meta?.filesystemWorkKey === 'string' && meta.filesystemWorkKey) {
      this.stmts.insertFilesystemWork.run(sourceId, meta.filesystemWorkKey, bookId, book.filePath);
    }
    // Prepared SELECT statements observe writes made on this same connection,
    // so no secondary in-memory index is necessary for newly inserted books.
  }

  dispose(): void {
    // Persistent indexes belong to the catalog and require no cleanup.
  }
}
