import { basename } from 'path';
import type { ImportedBook } from '../importers/types';
import { cleanBookAuthors, cleanBookDescription, cleanBookTitle, isUsefulDescription } from '../importers/metadataNormalize';
import type { LibraryRouter } from './libraryRouter';
import type { NormalizedGenres } from './genreNormalizer';

export const FORMAT_PRIMARY_PRIORITY: Record<string, number> = {
  EPUB: 1,
  FB2: 2, FBZ: 2,
  MOBI: 3, AZW: 3, AZW3: 3,
  PDF: 4,
  DJVU: 5,
  CBZ: 6,
  TXT: 7, MD: 7, RTF: 7, DOC: 7, DOCX: 7, HTM: 7, HTML: 7,
};

export function shouldMergeDuplicateMetadata(matchReason: string, titlesMatch: boolean): boolean {
  return titlesMatch || [
    'md5',
    'cover_md5',
    'isbn',
    'flib_id',
    'libgen_id',
    'inpx_lib_id',
    'filename',
  ].includes(matchReason);
}

export function coverFilenameFromBook(book: ImportedBook): string | undefined {
  const raw = book.sourceMetadata?.coverFilename || book.coverPath;
  if (!raw || typeof raw !== 'string') return undefined;
  return basename(raw.replace(/\\/g, '/'));
}

export function normalizeImportedBookMetadata(book: ImportedBook): void {
  const cleanTitle = cleanBookTitle(book.title);
  if (cleanTitle) book.title = cleanTitle;
  book.authors = cleanBookAuthors(book.authors);
  book.description = cleanBookDescription(book.description, book.title, book.authors);
}

export function clearBadExistingDescriptionForMerge(
  db: any,
  bookId: number,
  incoming: string | undefined,
  title?: string,
  authors: string[] = [],
): void {
  if (!incoming) return;
  const row = db.prepare('SELECT description FROM books WHERE id = ?').get(bookId) as { description: string | null } | undefined;
  if (row?.description && !isUsefulDescription(row.description, title, authors)) {
    db.prepare('UPDATE books SET description = NULL WHERE id = ?').run(bookId);
  }
}

export function assignBestPrimaryFile(db: any, bookId: number): void {
  const current = db.prepare(
    `SELECT 1 FROM book_files WHERE book_id = ? AND is_primary = 1 LIMIT 1`
  ).get(bookId);
  if (current) return;

  const files = db.prepare(
    `SELECT id, format FROM book_files WHERE book_id = ? ORDER BY id`
  ).all(bookId) as { id: number; format: string }[];
  if (files.length === 0) return;

  files.sort((left, right) =>
    (FORMAT_PRIMARY_PRIORITY[left.format.toUpperCase()] ?? 99) -
    (FORMAT_PRIMARY_PRIORITY[right.format.toUpperCase()] ?? 99) ||
    left.id - right.id,
  );
  db.prepare(`UPDATE book_files SET is_primary = CASE WHEN id = ? THEN 1 ELSE 0 END WHERE book_id = ?`)
    .run(files[0].id, bookId);
}

export function replaceBookLibrary(db: any, bookId: number, libraryId: number): void {
  db.prepare(`UPDATE books SET library_id = ?, updated_at = unixepoch() WHERE id = ?`)
    .run(libraryId, bookId);
  db.prepare(`DELETE FROM book_library_memberships WHERE book_id = ?`).run(bookId);
  db.prepare(`INSERT OR IGNORE INTO book_library_memberships (book_id, library_id) VALUES (?, ?)`)
    .run(bookId, libraryId);
}

export function ensureSingleBookLibrary(db: any, bookId: number, libraryId: number): void {
  db.prepare(`DELETE FROM book_library_memberships WHERE book_id = ? AND library_id != ?`)
    .run(bookId, libraryId);
  db.prepare(`INSERT OR IGNORE INTO book_library_memberships (book_id, library_id) VALUES (?, ?)`)
    .run(bookId, libraryId);
}

export function shouldMoveMergedBookLibrary(params: {
  sourceType: string;
  currentLibraryId: number | null | undefined;
  incomingLibraryId: number;
  normalizedGenres: NormalizedGenres;
  router: LibraryRouter;
}): boolean {
  const { sourceType, currentLibraryId, incomingLibraryId, normalizedGenres, router } = params;
  if (!incomingLibraryId || currentLibraryId === incomingLibraryId) return false;
  if (router.isDefaultLibrary(incomingLibraryId)) return false;

  if (router.isPeriodicalsLibrary(incomingLibraryId)) return true;
  if (router.isDefaultLibrary(currentLibraryId)) return true;

  if (sourceType === 'catalog_db' && normalizedGenres.genres.length > 0) return true;

  return false;
}

const CYRILLIC_RE = /[а-яА-ЯёЁ]/;

export function isRussianBook(book: ImportedBook): boolean {
  if (book.language) {
    return book.language === 'ru';
  }
  if (book.title && CYRILLIC_RE.test(book.title)) return true;
  if (book.description && CYRILLIC_RE.test(book.description)) return true;
  return false;
}

const CURRENT_YEAR = new Date().getFullYear();

export function sanitizeYear(year: number | null | undefined): number | null {
  if (year == null || year === 0) return null;
  if (year > CURRENT_YEAR) {
    const s = String(year);
    for (let i = 1; i < s.length; i++) {
      const candidate = Number(s.slice(0, i) + s.slice(i + 1));
      if (candidate >= 1000 && candidate <= CURRENT_YEAR) return candidate;
    }
    return null;
  }
  if (year < 1000) return null;
  return year;
}

export function calcDataQuality(
  book: ImportedBook,
  languageId: number | null,
  publisherId: number | null,
  hasSeries: boolean,
): number {
  let score = 0;
  if (book.title) score += 15;
  if (book.authors.length > 0) score += 15;
  if (book.description) score += 15;
  if (book.year) score += 10;
  if (book.isbn) score += 10;
  if (book.coverPath) score += 10;
  if (publisherId) score += 5;
  if (book.pages) score += 5;
  if (languageId) score += 5;
  if (hasSeries) score += 5;
  if (book.rating) score += 5;
  if (book.title && /[а-яА-ЯёЁ]/.test(book.title)) score += 2;
  if (book.description && /[а-яА-ЯёЁ]/.test(book.description)) score += 3;
  return Math.min(100, score);
}
