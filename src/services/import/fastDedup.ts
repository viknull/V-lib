import type { ImportedBook } from '../importers/types';
import {
  isSafeTitleForDedup,
  normalizeIsbn,
  normText,
} from './dedupKeyNormalizer';
import { DatabaseDedup, IndexedDatabaseDedup, disposeDatabaseDedupTables } from './databaseDedup';
import type { StrongDuplicateReason } from './dedupPolicy';
import { physicalIdentityKey } from './physicalFileIdentity';
import {
  ensurePeriodicalDetection,
  periodicalIdentityKey,
} from '@/services/periodicals/periodicalDetector';

export { normalizeIsbn, normText } from './dedupKeyNormalizer';

export interface DupMatch {
  bookId: number;
  reason: StrongDuplicateReason;
  title: string;
}

const DEFAULT_IN_MEMORY_BOOK_LIMIT = 250_000;

function parsePositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value || '', 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

export interface FastDedupOptions {
  /** Maximum active books for the low-latency in-memory mode. */
  maxInMemoryBooks?: number;
  /** Use persistent catalog indexes without preloading every existing book. */
  strategy?: 'auto' | 'indexed';
}

export class FastDedup {
  private md5Map = new Map<string, { bookId: number; title: string }>();
  private isbnMap = new Map<string, { bookId: number; title: string }>();
  private inpxMap = new Map<string, { bookId: number; title: string }>();
  private physicalFileMap = new Map<string, { bookId: number; title: string }>();
  private periodicalIssueMap = new Map<string, { bookId: number; title: string }>();
  private filesystemWorkMap = new Map<string, { bookId: number; title: string }>();
  private flibMap = new Map<string, { bookId: number; title: string }>();
  private libgenMap = new Map<string, { bookId: number; title: string }>();
  private titleAuthorMap = new Map<string, number>();
  private databaseDedup: DatabaseDedup | null = null;
  private indexedDedup: IndexedDatabaseDedup | null = null;
  private readonly insertFilesystemWork: any;
  private readonly upsertPhysicalFileIdentity: any;

  constructor(db: any, options: FastDedupOptions = {}) {
    this.insertFilesystemWork = db.prepare(`
      INSERT INTO book_source_filesystem_groups (
        source_id, work_key, book_id, representative_path, created_at, updated_at
      ) VALUES (?, ?, ?, ?, unixepoch(), unixepoch())
      ON CONFLICT(source_id, work_key) DO NOTHING
    `);
    this.upsertPhysicalFileIdentity = db.prepare(`
      INSERT INTO book_file_identities (
        source_id, file_path, storage_key, relative_path_key, book_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, unixepoch(), unixepoch())
      ON CONFLICT(source_id, file_path) DO UPDATE SET
        storage_key = excluded.storage_key,
        relative_path_key = excluded.relative_path_key,
        book_id = excluded.book_id,
        updated_at = unixepoch()
    `);
    if (options.strategy === 'indexed') {
      this.indexedDedup = new IndexedDatabaseDedup(db);
      console.log('  FastDedup: using persistent indexed lookups for delta import');
      return;
    }

    const maxInMemoryBooks = options.maxInMemoryBooks ?? parsePositiveInt(
      process.env.BOOKLIB_DEDUP_IN_MEMORY_MAX_BOOKS,
      DEFAULT_IN_MEMORY_BOOK_LIMIT,
    );
    const activeBookCount = (db.prepare(`
      SELECT COUNT(*) AS count FROM books WHERE deleted_at IS NULL
    `).get() as { count: number }).count;
    if (activeBookCount > maxInMemoryBooks) {
      console.log(
        `  FastDedup: ${activeBookCount.toLocaleString()} active books exceed ` +
        `${maxInMemoryBooks.toLocaleString()}; using disk-backed lookup`,
      );
      try {
        this.databaseDedup = new DatabaseDedup(db);
      } catch (error) {
        disposeDatabaseDedupTables(db);
        throw error;
      }
      return;
    }

    for (const r of db.prepare(`
      SELECT bf.md5, bf.book_id as bookId, b.title
      FROM book_files bf JOIN books b ON b.id = bf.book_id
      WHERE bf.md5 IS NOT NULL
    `).all() as any[]) {
      this.md5Map.set(String(r.md5).toLowerCase(), { bookId: r.bookId, title: r.title });
    }

    for (const r of db.prepare(`
      SELECT p.code, pi.edition_key, pi.issue_key, bpi.book_id AS bookId, b.title
      FROM book_periodical_issues bpi
      JOIN periodical_issues pi ON pi.id = bpi.issue_id
      JOIN periodicals p ON p.id = pi.periodical_id
      JOIN books b ON b.id = bpi.book_id
      WHERE b.deleted_at IS NULL AND bpi.status IN ('auto', 'confirmed')
      ORDER BY bpi.book_id ASC
    `).all() as any[]) {
      const key = `${r.code}\0${r.edition_key}\0${r.issue_key}`;
      if (!this.periodicalIssueMap.has(key)) {
        this.periodicalIssueMap.set(key, { bookId: r.bookId, title: r.title });
      }
    }

    for (const r of db.prepare(`
      SELECT isbn, id as bookId, title FROM books
      WHERE isbn IS NOT NULL AND deleted_at IS NULL
    `).all() as any[]) {
      const key = normalizeIsbn(r.isbn);
      if (key) this.isbnMap.set(key, { bookId: r.bookId, title: r.title });
    }

    for (const r of db.prepare(`
      SELECT bsi.source_id, bsi.lib_id, bsi.folder, bsi.book_id as bookId, b.title
      FROM book_source_inpx_records bsi JOIN books b ON b.id = bsi.book_id
      UNION ALL
      SELECT bsi.source_id, bsi.lib_id, bsi.folder, bsi.book_id as bookId, b.title
      FROM book_source_inpx bsi JOIN books b ON b.id = bsi.book_id
      WHERE NOT EXISTS (
        SELECT 1 FROM book_source_inpx_records exact
        WHERE exact.source_id = bsi.source_id
          AND IFNULL(exact.folder, '') = IFNULL(bsi.folder, '')
          AND exact.lib_id = bsi.lib_id
      )
    `).all() as any[]) {
      this.inpxMap.set(`${r.source_id}:${r.folder || ''}:${r.lib_id}`, { bookId: r.bookId, title: r.title });
    }

    for (const r of db.prepare(`
      SELECT i.storage_key, i.relative_path_key, i.book_id AS bookId, b.title
      FROM book_file_identities i
      JOIN books b ON b.id = i.book_id
      WHERE b.deleted_at IS NULL
      ORDER BY i.book_id ASC, i.source_id ASC, i.file_path ASC
    `).all() as any[]) {
      const key = `${r.storage_key}\0${r.relative_path_key}`;
      if (!this.physicalFileMap.has(key)) {
        this.physicalFileMap.set(key, { bookId: r.bookId, title: r.title });
      }
    }

    for (const r of db.prepare(`
      SELECT g.source_id, g.work_key, g.book_id AS bookId, b.title
      FROM book_source_filesystem_groups g
      JOIN books b ON b.id = g.book_id
      WHERE b.deleted_at IS NULL
    `).all() as any[]) {
      this.filesystemWorkMap.set(`${r.source_id}:${r.work_key}`, { bookId: r.bookId, title: r.title });
    }

    for (const r of db.prepare(`
      SELECT bsf.flib_id, bsf.book_id as bookId, b.title
      FROM book_source_flib bsf JOIN books b ON b.id = bsf.book_id
    `).all() as any[]) {
      this.flibMap.set(String(r.flib_id), { bookId: r.bookId, title: r.title });
    }

    for (const r of db.prepare(`
      SELECT bsl.libgen_id, bsl.book_id as bookId, b.title
      FROM book_source_libgen bsl JOIN books b ON b.id = bsl.book_id
    `).all() as any[]) {
      this.libgenMap.set(String(r.libgen_id), { bookId: r.bookId, title: r.title });
    }

    for (const r of db.prepare(`
      SELECT id, title, author, year FROM books WHERE deleted_at IS NULL AND title IS NOT NULL
    `).all() as any[]) {
      const normTitle = normText(r.title);
      const normAuthor = normText(r.author || '');
      if (normTitle.length < 2 || !normAuthor || !isSafeTitleForDedup(r.title)) continue;
      const key = normTitle + '\0' + normAuthor;
      if (!this.titleAuthorMap.has(key)) {
        this.titleAuthorMap.set(key, r.id);
      }
    }

    console.log(
      `  FastDedup preloaded: ${this.md5Map.size} md5, ${this.isbnMap.size} isbn, ` +
      `${this.inpxMap.size} inpx, ${this.physicalFileMap.size} physical files, ${this.filesystemWorkMap.size} filesystem work, ` +
        `${this.periodicalIssueMap.size} periodical issues, ${this.flibMap.size} flib, ${this.libgenMap.size} libgen, ` +
      `${this.titleAuthorMap.size} title+author`
    );
  }

  check(book: ImportedBook, sourceId: number): DupMatch | null {
    if (this.indexedDedup) return this.indexedDedup.check(book, sourceId);
    if (this.databaseDedup) return this.databaseDedup.check(book, sourceId);
    const meta = book.sourceMetadata;

    if (meta?.libId) {
      const hit = this.inpxMap.get(`${sourceId}:${meta.folder || ''}:${meta.libId}`);
      if (hit) return { ...hit, reason: 'inpx_lib_id' };
    }

    const physicalKey = physicalIdentityKey(meta?.physicalFileIdentity);
    if (physicalKey) {
      const hit = this.physicalFileMap.get(physicalKey);
      if (hit) return { ...hit, reason: 'physical_file_identity' };
    }

    const periodicalKey = periodicalIdentityKey(ensurePeriodicalDetection(book));
    if (periodicalKey) {
      const hit = this.periodicalIssueMap.get(periodicalKey);
      if (hit) return { ...hit, reason: 'periodical_issue' };
    }

    if (typeof meta?.filesystemWorkKey === 'string' && meta.filesystemWorkKey) {
      const hit = this.filesystemWorkMap.get(`${sourceId}:${meta.filesystemWorkKey}`);
      if (hit) return { ...hit, reason: 'filesystem_work_key' };
    }

    if (book.md5) {
      const hit = this.md5Map.get(String(book.md5).toLowerCase());
      if (hit) return { ...hit, reason: 'md5' };
    }

    if (book.isbn) {
      const isbnKey = normalizeIsbn(book.isbn);
      if (isbnKey) {
        const hit = this.isbnMap.get(isbnKey);
        if (hit) return { ...hit, reason: 'isbn' };
      }
    }

    if (meta?.flibId) {
      const hit = this.flibMap.get(String(meta.flibId));
      if (hit) return { ...hit, reason: 'flib_id' };
    }

    if (meta?.libgenId) {
      const hit = this.libgenMap.get(String(meta.libgenId));
      if (hit) return { ...hit, reason: 'libgen_id' };
    }

    if (book.title) {
      const normTitle = normText(book.title);
      if (normTitle.length > 1 && isSafeTitleForDedup(book.title)) {
        const normAuthor = normText(book.authors?.[0] || '');
        if (normAuthor) {
          const taBookId = this.titleAuthorMap.get(normTitle + '\0' + normAuthor);
          if (taBookId != null) {
            return { bookId: taBookId, title: book.title, reason: 'title_author' };
          }
        }
      }
    }

    return null;
  }

  register(book: ImportedBook, sourceId: number, bookId: number): void {
    if (this.indexedDedup) {
      this.indexedDedup.register(book, sourceId, bookId);
      return;
    }
    if (this.databaseDedup) {
      this.databaseDedup.register(book, sourceId, bookId);
      return;
    }
    const title = book.title;
    if (book.md5) this.md5Map.set(String(book.md5).toLowerCase(), { bookId, title });
    if (book.isbn) {
      const isbnKey = normalizeIsbn(book.isbn);
      if (isbnKey) this.isbnMap.set(isbnKey, { bookId, title });
    }
    const meta = book.sourceMetadata;
    const physical = meta?.physicalFileIdentity;
    const physicalKey = physicalIdentityKey(physical);
    if (physicalKey && physical) {
      this.upsertPhysicalFileIdentity.run(
        sourceId, book.filePath, physical.storageKey, physical.relativePathKey, bookId,
      );
      if (!this.physicalFileMap.has(physicalKey)) {
        this.physicalFileMap.set(physicalKey, { bookId, title });
      }
    }
    const periodicalKey = periodicalIdentityKey(ensurePeriodicalDetection(book));
    if (periodicalKey) this.periodicalIssueMap.set(periodicalKey, { bookId, title });
    if (typeof meta?.filesystemWorkKey === 'string' && meta.filesystemWorkKey) {
      this.insertFilesystemWork.run(sourceId, meta.filesystemWorkKey, bookId, book.filePath);
      this.filesystemWorkMap.set(`${sourceId}:${meta.filesystemWorkKey}`, { bookId, title });
    }
    if (meta?.libId) this.inpxMap.set(`${sourceId}:${meta.folder || ''}:${meta.libId}`, { bookId, title });
    if (meta?.flibId) this.flibMap.set(String(meta.flibId), { bookId, title });
    if (meta?.libgenId) this.libgenMap.set(String(meta.libgenId), { bookId, title });
    if (title) {
      const normTitle = normText(title);
      if (normTitle.length > 1 && isSafeTitleForDedup(title)) {
        const normAuthor = normText(book.authors?.[0] || '');
        if (normAuthor) {
          const taKey = normTitle + '\0' + normAuthor;
          if (!this.titleAuthorMap.has(taKey)) {
            this.titleAuthorMap.set(taKey, bookId);
          }
        }
      }
    }
  }

  /** Release temporary tables as soon as an import finishes or fails. */
  dispose(): void {
    this.indexedDedup?.dispose();
    this.indexedDedup = null;
    this.databaseDedup?.dispose();
    this.databaseDedup = null;
  }
}
