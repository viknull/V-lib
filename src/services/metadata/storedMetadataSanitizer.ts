import {
  analyzeBookDescription,
  normalizeBookRating,
  canonicalIsbnKey,
  normalizeIsbn,
  normalizePageCount,
  normalizePublicationYear,
  type DescriptionAnalysis,
} from './metadataNormalizer';
import {
  evaluateStoredMetadataQuality,
  isRealCoverPath,
  type MetadataQualityFlag,
} from './metadataQuality';
import type { StoredMetadataBookRow } from './storedMetadataBatchReader';

export const STORED_METADATA_CLEANUP_FIELDS = [
  'description',
  'isbn',
  'year',
  'pages',
  'rating',
  'cover_path',
  'data_quality',
] as const;

export type StoredMetadataCleanupField = typeof STORED_METADATA_CLEANUP_FIELDS[number];

export interface SanitizedStoredMetadataValues {
  id: number;
  description: string | null;
  isbn: string | null;
  isbnKey: string | null;
  year: number | null;
  pages: number | null;
  rating: number | null;
  cover_path: string | null;
  data_quality: number;
}

export interface StoredMetadataCleanupPlan {
  values: SanitizedStoredMetadataValues;
  changedFields: StoredMetadataCleanupField[];
  description: DescriptionAnalysis;
  descriptionAction: 'none' | 'normalize' | 'clear_junk' | 'preserve_uncertain';
  qualityFlags: MetadataQualityFlag[];
}

/**
 * Plans only deterministic cleanup. Invalid titles and short descriptions are
 * deliberately preserved because choosing a replacement requires human or
 * source-specific context.
 */
export function planStoredMetadataCleanup(
  book: StoredMetadataBookRow,
  authors: string[],
): StoredMetadataCleanupPlan {
  const description = analyzeBookDescription(book.description, book.title, authors);
  const descriptionAction = description.quality === 'junk'
    ? 'clear_junk'
    : description.quality === 'uncertain'
      ? 'preserve_uncertain'
      : description.quality === 'valid' && description.text !== book.description
        ? 'normalize'
        : 'none';
  const normalizedDescription = description.quality === 'valid'
    ? description.text ?? null
    : description.quality === 'junk'
      ? null
      : book.description;
  const normalizedIsbn = book.isbn == null ? null : normalizeIsbn(book.isbn) ?? null;
  const normalizedYear = book.year == null ? null : normalizePublicationYear(book.year) ?? null;
  const normalizedPages = book.pages == null ? null : normalizePageCount(book.pages) ?? null;
  const normalizedRating = book.rating == null ? null : normalizeBookRating(book.rating) ?? null;
  const normalizedCoverPath = book.cover_path == null || isRealCoverPath(book.cover_path)
    ? book.cover_path
    : null;

  const sanitizedBook = {
    ...book,
    description: normalizedDescription,
    isbn: normalizedIsbn,
    isbnKey: canonicalIsbnKey(normalizedIsbn) ?? null,
    year: normalizedYear,
    pages: normalizedPages,
    rating: normalizedRating,
    cover_path: normalizedCoverPath,
  };
  const quality = evaluateStoredMetadataQuality(sanitizedBook, authors);
  const values: SanitizedStoredMetadataValues = {
    id: book.id,
    description: normalizedDescription,
    isbn: normalizedIsbn,
    isbnKey: canonicalIsbnKey(normalizedIsbn) ?? null,
    year: normalizedYear,
    pages: normalizedPages,
    rating: normalizedRating,
    cover_path: normalizedCoverPath,
    data_quality: quality.score,
  };

  const changedFields = STORED_METADATA_CLEANUP_FIELDS.filter(field => {
    if (field === 'data_quality') return book.data_quality !== values.data_quality;
    return book[field] !== values[field];
  });

  return { values, changedFields, description, descriptionAction, qualityFlags: quality.flags };
}
