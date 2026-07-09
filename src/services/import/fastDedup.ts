import { basename } from 'path';
import type { Source } from '@/types/library';
import type { ImportedBook } from '../importers/types';
import { isSafeTitleForDedup } from '../extractors/filenameParser';

export interface DupMatch {
  bookId: number;
  reason: string;
  title: string;
}

interface CoverMd5Lookup {
  getOrCompute(filename: string | undefined): string | undefined;
}

const TITLE_WATERMARK_RE = /\b(?:tlgm|t\.me\/\S+|@\w{3,}|it[_-]?boooks?|flibusta)\b.*/i;

export function normText(s: string): string {
  return s.toLowerCase()
    .replace(TITLE_WATERMARK_RE, '')
    .replace(/ё/g, 'е')
    .replace(/[-—]/g, ' ')
    .replace(/[«»""''.,!?()[\]{}/\\#№@;:+*~`^%$&=|<>_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function fileStemFromPath(filePath: string): string {
  const withoutQuery = filePath.split(/[?#]/, 1)[0] || filePath;
  const lastPart = basename(withoutQuery.replace(/\\/g, '/'));
  return lastPart
    .replace(/\.(fb2|epub|djvu?|pdf|mobi|azw3?|cbz|txt|md|docx?|rtf|html?)(\.(zip|gz|rar))?$/i, '')
    .replace(/\.[^/.]{1,5}$/i, '')
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function filenameDedupKey(filePath: string | undefined, fallbackName?: string): string {
  const stem = fileStemFromPath(fallbackName || filePath || '');
  if (!stem || !isSafeTitleForDedup(stem)) return '';
  const key = normText(stem);
  const significantWords = key.split(/\s+/).filter(word => word.length > 2);
  if (key.length < 8 || significantWords.length < 2) return '';
  if (/^\d+(?:\s+\d+)*$/.test(key)) return '';
  return key;
}

function normalizeIsbn(raw: string): string | null {
  const normalized = raw.replace(/[\-\s]/g, '').toUpperCase();
  if (normalized.length < 10) return null;
  if (/^[0\-\.NA_]+$/i.test(normalized)) return null;
  return normalized;
}

export class FastDedup {
  private md5Map = new Map<string, { bookId: number; title: string }>();
  private isbnMap = new Map<string, { bookId: number; title: string }>();
  private inpxMap = new Map<string, { bookId: number; title: string }>();
  private flibMap = new Map<string, { bookId: number; title: string }>();
  private libgenMap = new Map<string, { bookId: number; title: string }>();
  private filenameMap = new Map<string, { bookId: number; title: string }>();
  private ambiguousFilenameKeys = new Set<string>();
  private coverMd5Map = new Map<string, { bookId: number; title: string }>();
  private ambiguousCoverMd5 = new Set<string>();
  private titleAuthorMap = new Map<string, number>();
  private titleOnlyMap = new Map<string, number>();
  private titleYearMap = new Map<string, number>();

  constructor(db: any) {
    for (const r of db.prepare(`
      SELECT bf.md5, bf.book_id as bookId, b.title
      FROM book_files bf JOIN books b ON b.id = bf.book_id
      WHERE bf.md5 IS NOT NULL
    `).all() as any[]) {
      this.md5Map.set(String(r.md5).toLowerCase(), { bookId: r.bookId, title: r.title });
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
      FROM book_source_inpx bsi JOIN books b ON b.id = bsi.book_id
    `).all() as any[]) {
      this.inpxMap.set(`${r.source_id}:${r.folder || ''}:${r.lib_id}`, { bookId: r.bookId, title: r.title });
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
      SELECT bf.file_path, bf.book_id as bookId, b.title
      FROM book_files bf JOIN books b ON b.id = bf.book_id
      WHERE bf.file_path IS NOT NULL AND b.deleted_at IS NULL
    `).all() as any[]) {
      const key = filenameDedupKey(r.file_path);
      if (!key || this.ambiguousFilenameKeys.has(key)) continue;
      const existing = this.filenameMap.get(key);
      if (!existing) {
        this.filenameMap.set(key, { bookId: r.bookId, title: r.title });
      } else if (existing.bookId !== r.bookId) {
        this.filenameMap.delete(key);
        this.ambiguousFilenameKeys.add(key);
      }
    }

    for (const r of db.prepare(`
      SELECT id, title, author, year FROM books WHERE deleted_at IS NULL AND title IS NOT NULL
    `).all() as any[]) {
      const normTitle = normText(r.title);
      if (normTitle.length < 2 || !isSafeTitleForDedup(r.title)) continue;
      const key = normTitle + '\0' + normText(r.author || '');
      if (!this.titleAuthorMap.has(key)) {
        this.titleAuthorMap.set(key, r.id);
      }
      if (!this.titleOnlyMap.has(normTitle)) {
        this.titleOnlyMap.set(normTitle, r.id);
      }
      if (r.year && r.year > 1900) {
        const tyKey = normTitle + '\0' + r.year;
        if (!this.titleYearMap.has(tyKey)) {
          this.titleYearMap.set(tyKey, r.id);
        }
      }
    }

    console.log(
      `  FastDedup preloaded: ${this.md5Map.size} md5, ${this.isbnMap.size} isbn, ` +
      `${this.inpxMap.size} inpx, ${this.flibMap.size} flib, ${this.libgenMap.size} libgen, ` +
      `${this.filenameMap.size} filenames, ` +
      `${this.coverMd5Map.size} cover-md5, ` +
      `${this.titleAuthorMap.size} title+author, ${this.titleOnlyMap.size} title-only, ` +
      `${this.titleYearMap.size} title+year`
    );
  }

  check(book: ImportedBook, sourceId: number): DupMatch | null {
    const meta = book.sourceMetadata;

    if (meta?.libId) {
      const hit = this.inpxMap.get(`${sourceId}:${meta.folder || ''}:${meta.libId}`);
      if (hit) return { ...hit, reason: 'inpx_lib_id' };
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

    const filenameKey = filenameDedupKey(book.filePath, meta?.originalFilename);
    if (filenameKey) {
      const hit = this.filenameMap.get(filenameKey);
      if (hit && !this.ambiguousFilenameKeys.has(filenameKey)) return { ...hit, reason: 'filename' };
    }

    const coverMd5 = typeof meta?.coverMd5 === 'string' ? meta.coverMd5.toLowerCase() : '';
    if (coverMd5 && !this.ambiguousCoverMd5.has(coverMd5)) {
      const hit = this.coverMd5Map.get(coverMd5);
      if (hit) return { ...hit, reason: 'cover_md5' };
    }

    if (book.title) {
      const normTitle = normText(book.title);
      if (normTitle.length > 1 && isSafeTitleForDedup(book.title)) {
        const taKey = normTitle + '\0' + normText(book.authors?.[0] || '');
        const taBookId = this.titleAuthorMap.get(taKey);
        if (taBookId != null) {
          return { bookId: taBookId, title: book.title, reason: 'title_author' };
        }

        const hasNoAuthors = !book.authors || book.authors.length === 0 || book.authors.every(a => !a?.trim());
        if (hasNoAuthors) {
          const titleOnlyId = this.titleOnlyMap.get(normTitle);
          if (titleOnlyId != null) {
            return { bookId: titleOnlyId, title: book.title, reason: 'title_author' };
          }
        }

        if (book.year && book.year > 1900) {
          const tyKey = normTitle + '\0' + book.year;
          const tyBookId = this.titleYearMap.get(tyKey);
          if (tyBookId != null) {
            return { bookId: tyBookId, title: book.title, reason: 'title_year' };
          }
        }
      }
    }

    return null;
  }

  register(book: ImportedBook, sourceId: number, bookId: number): void {
    const title = book.title;
    if (book.md5) this.md5Map.set(String(book.md5).toLowerCase(), { bookId, title });
    if (book.isbn) {
      const isbnKey = normalizeIsbn(book.isbn);
      if (isbnKey) this.isbnMap.set(isbnKey, { bookId, title });
    }
    const meta = book.sourceMetadata;
    if (meta?.libId) this.inpxMap.set(`${sourceId}:${meta.folder || ''}:${meta.libId}`, { bookId, title });
    if (meta?.flibId) this.flibMap.set(String(meta.flibId), { bookId, title });
    if (meta?.libgenId) this.libgenMap.set(String(meta.libgenId), { bookId, title });
    const filenameKey = filenameDedupKey(book.filePath, meta?.originalFilename);
    if (filenameKey && !this.ambiguousFilenameKeys.has(filenameKey)) {
      const existing = this.filenameMap.get(filenameKey);
      if (!existing) {
        this.filenameMap.set(filenameKey, { bookId, title });
      } else if (existing.bookId !== bookId) {
        this.filenameMap.delete(filenameKey);
        this.ambiguousFilenameKeys.add(filenameKey);
      }
    }
    this.registerCoverMd5(book.sourceMetadata?.coverMd5, bookId, title);
    if (title) {
      const normTitle = normText(title);
      if (normTitle.length > 1 && isSafeTitleForDedup(title)) {
        const taKey = normTitle + '\0' + normText(book.authors?.[0] || '');
        if (!this.titleAuthorMap.has(taKey)) {
          this.titleAuthorMap.set(taKey, bookId);
        }
        if (!this.titleOnlyMap.has(normTitle)) {
          this.titleOnlyMap.set(normTitle, bookId);
        }
        if (book.year && book.year > 1900) {
          const tyKey = normTitle + '\0' + book.year;
          if (!this.titleYearMap.has(tyKey)) {
            this.titleYearMap.set(tyKey, bookId);
          }
        }
      }
    }
  }

  registerCoverMd5(rawHash: unknown, bookId: number, title: string): void {
    if (typeof rawHash !== 'string' || !/^[a-f0-9]{32}$/i.test(rawHash)) return;
    const hash = rawHash.toLowerCase();
    if (this.ambiguousCoverMd5.has(hash)) return;
    const existing = this.coverMd5Map.get(hash);
    if (!existing) {
      this.coverMd5Map.set(hash, { bookId, title });
    } else if (existing.bookId !== bookId) {
      this.coverMd5Map.delete(hash);
      this.ambiguousCoverMd5.add(hash);
    }
  }

  preloadCoverMd5FromSource(db: any, source: Source, store: CoverMd5Lookup | null): void {
    if (!store || (source.type !== 'filesystem' && source.type !== 'catalog_db')) return;
    const rows = source.type === 'filesystem'
      ? db.prepare(`
          SELECT bfs.cover_filename as coverFilename, bfs.book_id as bookId, b.title
          FROM book_source_filesystem bfs JOIN books b ON b.id = bfs.book_id
          WHERE bfs.source_id = ? AND bfs.cover_filename IS NOT NULL
        `).all(source.id) as { coverFilename: string; bookId: number; title: string }[]
      : db.prepare(`
          SELECT bsc.cover_filename as coverFilename, bsc.book_id as bookId, b.title
          FROM book_source_catalog bsc JOIN books b ON b.id = bsc.book_id
          WHERE bsc.source_id = ? AND bsc.cover_filename IS NOT NULL
        `).all(source.id) as { coverFilename: string; bookId: number; title: string }[];

    for (const row of rows) {
      const hash = store.getOrCompute(row.coverFilename);
      if (hash) this.registerCoverMd5(hash, row.bookId, row.title);
    }
  }
}
