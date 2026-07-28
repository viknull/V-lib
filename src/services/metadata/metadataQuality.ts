import {
  cleanBookAuthors,
  cleanBookDescription,
  cleanBookTitle,
  normalizeBookRating,
  normalizeIsbn,
  normalizeLanguageCode,
  normalizePageCount,
  normalizePublicationYear,
} from './metadataNormalizer';

export type MetadataQualityFlag =
  | 'missing_title'
  | 'invalid_title'
  | 'missing_authors'
  | 'invalid_description'
  | 'invalid_year'
  | 'invalid_isbn'
  | 'invalid_cover'
  | 'invalid_pages'
  | 'invalid_language'
  | 'invalid_rating';

export interface MetadataQualityInput {
  title?: string | null;
  author?: string | null;
  authors?: string[] | null;
  description?: string | null;
  year?: number | null;
  isbn?: string | null;
  coverPath?: string | null;
  publisher?: string | number | null;
  pages?: number | null;
  language?: string | number | null;
  hasSeries?: boolean;
  rating?: number | null;
}

export interface MetadataQualityResult {
  score: number;
  flags: MetadataQualityFlag[];
}

export interface StoredMetadataQualityRow {
  title: string;
  author: string | null;
  description: string | null;
  year: number | null;
  isbn: string | null;
  cover_path: string | null;
  publisher_id: number | null;
  pages: number | null;
  language_id: number | null;
  rating: number | null;
  has_series: number;
}

export function isRealCoverPath(value: string | null | undefined): boolean {
  if (!value) return false;
  return !/(?:placeholder|default[-_ ]?cover|data:image\/svg\+xml)/i.test(value);
}

function hasKnownLanguage(value: string | number | null | undefined): boolean {
  if (typeof value === 'number') return Number.isInteger(value) && value > 0;
  return normalizeLanguageCode(value) !== undefined;
}

/** Quality measures validated canonical data, not just non-null columns. */
export function evaluateMetadataQuality(input: MetadataQualityInput): MetadataQualityResult {
  const flags: MetadataQualityFlag[] = [];
  let score = 0;

  const title = cleanBookTitle(input.title);
  if (title) score += 15;
  else flags.push(input.title ? 'invalid_title' : 'missing_title');

  const rawAuthors = input.authors?.length ? input.authors : [input.author];
  const authors = cleanBookAuthors(rawAuthors);
  if (authors.length > 0) score += 15;
  else flags.push('missing_authors');

  if (input.description) {
    if (cleanBookDescription(input.description, title, authors)) score += 15;
    else flags.push('invalid_description');
  }

  if (input.year != null) {
    if (normalizePublicationYear(input.year) != null) score += 8;
    else flags.push('invalid_year');
  }

  if (input.isbn) {
    if (normalizeIsbn(input.isbn)) score += 12;
    else flags.push('invalid_isbn');
  }

  if (input.coverPath) {
    if (isRealCoverPath(input.coverPath)) score += 10;
    else flags.push('invalid_cover');
  }

  if (input.publisher) score += 5;

  if (input.pages != null) {
    if (normalizePageCount(input.pages) != null) score += 5;
    else flags.push('invalid_pages');
  }

  if (input.language != null && input.language !== '') {
    if (hasKnownLanguage(input.language)) score += 5;
    else flags.push('invalid_language');
  }

  if (input.hasSeries) score += 5;

  if (input.rating != null) {
    if (normalizeBookRating(input.rating) != null) score += 5;
    else flags.push('invalid_rating');
  }

  return { score: Math.min(100, score), flags };
}

export function evaluateStoredMetadataQuality(
  row: StoredMetadataQualityRow,
  authors: string[],
): MetadataQualityResult {
  return evaluateMetadataQuality({
    title: row.title,
    author: row.author,
    authors,
    description: row.description,
    year: row.year,
    isbn: row.isbn,
    coverPath: row.cover_path,
    publisher: row.publisher_id,
    pages: row.pages,
    language: row.language_id,
    hasSeries: Boolean(row.has_series),
    rating: row.rating,
  });
}

/** Recalculate derived quality after relations or scalar fields have changed. */
export function recalculateStoredBookDataQuality(db: any, bookId: number): number | null {
  const row = db.prepare(`
    SELECT
      title, author, description, year, isbn, cover_path,
      publisher_id, pages, language_id, rating,
      EXISTS(SELECT 1 FROM book_series WHERE book_id = books.id) AS has_series
    FROM books
    WHERE id = ?
  `).get(bookId) as StoredMetadataQualityRow | undefined;
  if (!row) return null;

  const authors = (db.prepare(`
    SELECT ea.name
    FROM book_authors ba
    JOIN enum_authors ea ON ea.id = ba.author_id
    WHERE ba.book_id = ?
    ORDER BY ba.position, ea.id
  `).all(bookId) as { name: string }[]).map(item => item.name);

  const quality = evaluateStoredMetadataQuality(row, authors).score;

  db.prepare(`UPDATE books SET data_quality = ? WHERE id = ?`).run(quality, bookId);
  return quality;
}
