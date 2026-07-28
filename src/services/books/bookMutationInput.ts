import type { Book } from '@/types';
import {
  analyzeBookDescription,
  cleanBookAuthor,
  cleanBookAuthors,
  cleanBookTitle,
  normalizeBookRating,
  normalizeIsbn,
  normalizeLanguageCode,
  normalizePageCount,
  normalizePublicationYear,
} from '../metadata/metadataNormalizer';

export class BookMutationValidationError extends Error {
  constructor(message: string, readonly detail?: unknown) {
    super(message);
    this.name = 'BookMutationValidationError';
  }
}

export interface ParsedBookEditorMutation {
  updates: Partial<Book>;
  libraryId?: number | null;
  categoryIds?: number[];
}

const ALLOWED_FIELDS = new Set([
  'title', 'author', 'authors', 'series', 'seriesIndex', 'seriesList',
  'language', 'description', 'genres', 'tags', 'subjects', 'year',
  'publisher', 'isbn', 'pages', 'rating', 'ratingCount', 'ageRestriction',
  'coverPath', 'libraryId', 'categoryIds',
]);

function asRecord(input: unknown): Record<string, unknown> {
  if (typeof input !== 'object' || input == null || Array.isArray(input)) {
    throw new BookMutationValidationError('Request body must be a JSON object');
  }
  return input as Record<string, unknown>;
}

function nullableString(value: unknown, field: string, maxLength: number): string | undefined {
  if (value == null || value === '') return undefined;
  if (typeof value !== 'string') throw new BookMutationValidationError(`${field} must be a string`);
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length > maxLength) {
    throw new BookMutationValidationError(`${field} must be at most ${maxLength} characters`);
  }
  return normalized || undefined;
}

function stringArray(value: unknown, field: string, maxItems = 500): string[] {
  if (!Array.isArray(value)) throw new BookMutationValidationError(`${field} must be an array`);
  if (value.length > maxItems) {
    throw new BookMutationValidationError(`${field} must contain at most ${maxItems} items`);
  }
  const result: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < value.length; index++) {
    if (typeof value[index] !== 'string') {
      throw new BookMutationValidationError(`${field}[${index}] must be a string`);
    }
    const item = (value[index] as string).replace(/\s+/g, ' ').trim();
    if (!item) continue;
    if (item.length > 200) {
      throw new BookMutationValidationError(`${field}[${index}] must be at most 200 characters`);
    }
    const key = item.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е');
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

function nullableNumber(value: unknown, field: string): number | undefined {
  if (value == null || value === '') return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new BookMutationValidationError(`${field} must be a finite number`);
  }
  return value;
}

function nullableInteger(value: unknown, field: string, minimum: number, maximum: number): number | undefined {
  const number = nullableNumber(value, field);
  if (number == null) return undefined;
  if (!Number.isInteger(number) || number < minimum || number > maximum) {
    throw new BookMutationValidationError(`${field} must be an integer from ${minimum} to ${maximum}`);
  }
  return number;
}

function parseCategoryIds(value: unknown): number[] {
  if (!Array.isArray(value)) throw new BookMutationValidationError('categoryIds must be an array');
  if (value.length > 1_000) throw new BookMutationValidationError('categoryIds must contain at most 1000 items');
  const result = new Set<number>();
  for (let index = 0; index < value.length; index++) {
    const id = value[index];
    if (!Number.isSafeInteger(id) || Number(id) <= 0) {
      throw new BookMutationValidationError(`categoryIds[${index}] must be a positive integer`);
    }
    result.add(Number(id));
  }
  return [...result];
}

export function parseBookCategoryMutation(input: unknown): number[] {
  const body = asRecord(input);
  const fields = Object.keys(body);
  if (fields.length !== 1 || fields[0] !== 'categoryIds') {
    throw new BookMutationValidationError('Request must contain only categoryIds');
  }
  return parseCategoryIds(body.categoryIds);
}

export function parseBookEditorMutation(input: unknown): ParsedBookEditorMutation {
  const body = asRecord(input);
  const unknownFields = Object.keys(body).filter(field => !ALLOWED_FIELDS.has(field));
  if (unknownFields.length > 0) {
    throw new BookMutationValidationError('Request contains unsupported fields', { fields: unknownFields });
  }
  if (Object.keys(body).length === 0) throw new BookMutationValidationError('Nothing to update');

  const updates: Partial<Book> = {};
  if ('title' in body) {
    if (typeof body.title !== 'string') throw new BookMutationValidationError('title must be a string');
    const title = cleanBookTitle(body.title);
    if (!title) throw new BookMutationValidationError('title is invalid');
    updates.title = title;
  }

  let primaryAuthor: string | undefined;
  if ('author' in body) {
    const rawAuthor = nullableString(body.author, 'author', 120);
    primaryAuthor = rawAuthor ? cleanBookAuthor(rawAuthor) : undefined;
    if (rawAuthor && !primaryAuthor) throw new BookMutationValidationError('author is invalid');
    updates.author = primaryAuthor;
  }
  if ('authors' in body) {
    const rawAuthors = stringArray(body.authors, 'authors', 100);
    const authors = cleanBookAuthors(rawAuthors);
    if (authors.length !== rawAuthors.length) throw new BookMutationValidationError('authors contain invalid values');
    updates.authors = primaryAuthor ? cleanBookAuthors([primaryAuthor, ...authors]) : authors;
    updates.author = primaryAuthor ?? updates.authors[0];
  } else if ('author' in body) {
    updates.authors = primaryAuthor ? [primaryAuthor] : [];
  }

  if ('description' in body) {
    if (body.description != null && typeof body.description !== 'string') {
      throw new BookMutationValidationError('description must be a string or null');
    }
    const rawDescription = typeof body.description === 'string' ? body.description : undefined;
    if (rawDescription && rawDescription.length > 100_000) {
      throw new BookMutationValidationError('description must be at most 100000 characters');
    }
    const analysis = analyzeBookDescription(
      rawDescription,
      updates.title,
      updates.authors ?? (primaryAuthor ? [primaryAuthor] : []),
    );
    if (rawDescription?.trim() && analysis.quality === 'junk') {
      throw new BookMutationValidationError('description contains a service placeholder', {
        reason: analysis.reason,
      });
    }
    updates.description = analysis.text;
  }

  if ('language' in body) {
    const rawLanguage = nullableString(body.language, 'language', 50);
    const language = rawLanguage ? normalizeLanguageCode(rawLanguage) : undefined;
    if (rawLanguage && !language) throw new BookMutationValidationError('language is not supported');
    updates.language = language;
  }
  if ('publisher' in body) updates.publisher = nullableString(body.publisher, 'publisher', 200);
  if ('coverPath' in body) {
    const coverPath = nullableString(body.coverPath, 'coverPath', 2_048);
    updates.coverPath = coverPath ?? null;
  }
  if ('isbn' in body) {
    const rawIsbn = nullableString(body.isbn, 'isbn', 40);
    const isbn = rawIsbn ? normalizeIsbn(rawIsbn) : undefined;
    if (rawIsbn && !isbn) throw new BookMutationValidationError('isbn checksum is invalid');
    updates.isbn = isbn;
  }

  if ('year' in body) {
    const rawYear = nullableNumber(body.year, 'year');
    const year = rawYear == null ? undefined : normalizePublicationYear(rawYear);
    if (rawYear != null && year == null) throw new BookMutationValidationError('year is outside the supported range');
    updates.year = year;
  }
  if ('pages' in body) {
    const rawPages = nullableNumber(body.pages, 'pages');
    const pages = rawPages == null ? undefined : normalizePageCount(rawPages);
    if (rawPages != null && pages == null) throw new BookMutationValidationError('pages is outside the supported range');
    updates.pages = pages;
  }
  if ('rating' in body) {
    const rawRating = nullableNumber(body.rating, 'rating');
    const rating = rawRating == null ? undefined : normalizeBookRating(rawRating);
    if (rawRating != null && rating == null) throw new BookMutationValidationError('rating must be greater than 0 and at most 5');
    updates.rating = rating;
  }
  if ('ratingCount' in body) {
    updates.ratingCount = nullableInteger(body.ratingCount, 'ratingCount', 0, Number.MAX_SAFE_INTEGER);
  }
  if ('ageRestriction' in body) {
    updates.ageRestriction = nullableInteger(body.ageRestriction, 'ageRestriction', 0, 99);
  }

  if ('genres' in body) updates.genres = stringArray(body.genres, 'genres');
  if ('tags' in body) updates.tags = stringArray(body.tags, 'tags');
  if ('subjects' in body) updates.subjects = stringArray(body.subjects, 'subjects');

  if ('seriesList' in body) {
    if (!Array.isArray(body.seriesList)) throw new BookMutationValidationError('seriesList must be an array');
    if (body.seriesList.length > 100) throw new BookMutationValidationError('seriesList must contain at most 100 items');
    const seriesList: NonNullable<Book['seriesList']> = [];
    for (let index = 0; index < body.seriesList.length; index++) {
      const rawSeries = body.seriesList[index];
      const series = asRecord(rawSeries);
      const name = nullableString(series.name, `seriesList[${index}].name`, 200);
      if (!name) continue;
      const seriesIndex = nullableNumber(series.index, `seriesList[${index}].index`);
      if (seriesIndex != null && seriesIndex < 0) {
        throw new BookMutationValidationError(`seriesList[${index}].index must be at least 0`);
      }
      seriesList.push({ name, index: seriesIndex, position: seriesList.length + 1 });
    }
    updates.seriesList = seriesList;
  } else if ('series' in body || 'seriesIndex' in body) {
    if ('series' in body) updates.series = nullableString(body.series, 'series', 200);
    if ('seriesIndex' in body) {
      const seriesIndex = nullableNumber(body.seriesIndex, 'seriesIndex');
      if (seriesIndex != null && seriesIndex < 0) {
        throw new BookMutationValidationError('seriesIndex must be at least 0');
      }
      updates.seriesIndex = seriesIndex;
    }
  }

  let libraryId: number | null | undefined;
  if ('libraryId' in body) {
    libraryId = body.libraryId == null
      ? null
      : nullableInteger(body.libraryId, 'libraryId', 1, Number.MAX_SAFE_INTEGER);
  }
  const categoryIds = 'categoryIds' in body ? parseCategoryIds(body.categoryIds) : undefined;
  return { updates, libraryId, categoryIds };
}
