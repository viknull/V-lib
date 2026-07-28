import { assignBookLibrary } from '@/services/books/bookLibraryAssignment';
import type { ImportedBook } from '../importers/types';
import { isUsefulDescription } from '../importers/metadataNormalize';
import { normalizeBookMetadata, normalizePublicationYear } from '../metadata/metadataNormalizer';
import { evaluateMetadataQuality } from '../metadata/metadataQuality';
import type { LibraryRouter } from './libraryRouter';
import type { NormalizedGenres } from './genreNormalizer';
import { isStrongDuplicateReason } from './dedupPolicy';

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
  // Filename and cover similarity are discovery signals, not identities. They
  // must never authorize metadata mutation on their own.
  // A filesystem work key proves that two representations belong on one card,
  // but does not prove which extractor supplied the better bibliographic
  // metadata. Until field-level provenance is available, only merge metadata
  // from sibling files when their resolved titles agree.
  return titlesMatch || (
    isStrongDuplicateReason(matchReason)
    && matchReason !== 'title_author'
    && matchReason !== 'filesystem_work_key'
    // A shared local file proves that cards are duplicates, but catalog rows
    // pointing at that file can contain contradictory bibliographic claims.
    // Keep those claims linked to the surviving card; do not overwrite fields
    // unless the resolved titles agree.
    && matchReason !== 'physical_file_identity'
    // The same issue can be named differently by sources. Its identity is
    // enough to attach the file, but not enough to overwrite curated fields.
    && matchReason !== 'periodical_issue'
  );
}

export function normalizeImportedBookMetadata(book: ImportedBook): void {
  const normalized = normalizeBookMetadata(book);
  // A title is required by ImportedBook. Keep the original as a last resort so
  // the caller can apply its source-specific filename fallback, but never use
  // an unvalidated value for the remaining fields.
  if (normalized.title) book.title = normalized.title;
  book.authors = normalized.authors;
  book.description = normalized.description;
  book.language = normalized.language;
  book.isbn = normalized.isbn;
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
  assignBookLibrary(db, bookId, libraryId);
}

export function ensureSingleBookLibrary(db: any, bookId: number, libraryId: number): void {
  assignBookLibrary(db, bookId, libraryId);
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

const CURRENT_YEAR = new Date().getFullYear();

export function sanitizeYear(year: number | null | undefined): number | null {
  if (year == null || year === 0) return null;
  const validYear = normalizePublicationYear(year);
  if (validYear != null) return validYear;
  if (year > CURRENT_YEAR) {
    const s = String(year);
    for (let i = 1; i < s.length; i++) {
      const candidate = Number(s.slice(0, i) + s.slice(i + 1));
      const repairedYear = normalizePublicationYear(candidate);
      if (repairedYear != null) return repairedYear;
    }
    return null;
  }
  return null;
}

export function calcDataQuality(
  book: ImportedBook,
  languageId: number | null,
  publisherId: number | null,
  hasSeries: boolean,
): number {
  return evaluateMetadataQuality({
    title: book.title,
    authors: book.authors,
    description: book.description,
    year: book.year,
    isbn: book.isbn,
    coverPath: book.coverPath,
    publisher: publisherId,
    pages: book.pages,
    language: languageId,
    hasSeries,
    rating: book.rating,
  }).score;
}
