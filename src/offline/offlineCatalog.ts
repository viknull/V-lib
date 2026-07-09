import type { Book } from '@/types';
import type { OfflineBookRecord, OfflineProgressRecord } from './types';

export type OfflineViewMode = 'grid' | 'list';
export type OfflineProgressFilter = 'all' | 'started' | 'not_started' | 'completed';

export interface OfflineCatalogItem {
  record: OfflineBookRecord;
  book: Book;
  progress: OfflineProgressRecord | null;
}

export interface OfflineCatalogFilters {
  query: string;
  format: string;
  genre: string;
  author: string;
  language: string;
  progress: OfflineProgressFilter;
}

export interface OfflineCatalogFacets {
  formats: string[];
  genres: string[];
  authors: string[];
  languages: string[];
}

const emptyFilters: OfflineCatalogFilters = {
  query: '',
  format: 'all',
  genre: 'all',
  author: 'all',
  language: 'all',
  progress: 'all',
};

export function getDefaultOfflineFilters(): OfflineCatalogFilters {
  return { ...emptyFilters };
}

function normalize(value: unknown): string {
  return String(value ?? '').trim().toLocaleLowerCase('ru-RU');
}

function getAuthors(book: Book): string[] {
  if (book.authors?.length) return book.authors.filter(Boolean);
  return book.author ? [book.author] : [];
}

function getFormat(item: OfflineCatalogItem): string {
  return (item.book.primaryFormat ?? item.record.primaryFormat ?? item.book.formats?.[0] ?? 'unknown').toUpperCase();
}

function getSearchText(item: OfflineCatalogItem): string {
  const book = item.book;
  return normalize([
    book.title,
    ...getAuthors(book),
    book.series,
    ...(book.genres ?? []),
    ...(book.tags ?? []),
    book.language,
    book.year,
    getFormat(item),
  ].filter(Boolean).join(' '));
}

function hasStartedProgress(progress: OfflineProgressRecord | null): boolean {
  return Boolean(progress && ((progress.fraction ?? 0) > 0 || progress.cfi || progress.locationCfi || progress.sectionIndex != null));
}

function isCompleted(progress: OfflineProgressRecord | null): boolean {
  return Boolean(progress?.isCompleted || (progress?.fraction ?? 0) >= 0.999);
}

export function buildOfflineFacets(items: OfflineCatalogItem[]): OfflineCatalogFacets {
  const formats = new Set<string>();
  const genres = new Set<string>();
  const authors = new Set<string>();
  const languages = new Set<string>();

  for (const item of items) {
    formats.add(getFormat(item));
    for (const genre of item.book.genres ?? []) genres.add(genre);
    for (const author of getAuthors(item.book)) authors.add(author);
    if (item.book.language) languages.add(item.book.language.toUpperCase());
  }

  const sortStrings = (values: Set<string>) => [...values].sort((a, b) => a.localeCompare(b, 'ru'));
  return {
    formats: sortStrings(formats),
    genres: sortStrings(genres),
    authors: sortStrings(authors),
    languages: sortStrings(languages),
  };
}

export function filterOfflineItems(
  items: OfflineCatalogItem[],
  filters: OfflineCatalogFilters,
): OfflineCatalogItem[] {
  const query = normalize(filters.query);

  return items.filter((item) => {
    if (query && !getSearchText(item).includes(query)) return false;
    if (filters.format !== 'all' && getFormat(item) !== filters.format) return false;
    if (filters.genre !== 'all' && !(item.book.genres ?? []).includes(filters.genre)) return false;
    if (filters.author !== 'all' && !getAuthors(item.book).includes(filters.author)) return false;
    if (filters.language !== 'all' && (item.book.language ?? '').toUpperCase() !== filters.language) return false;
    if (filters.progress === 'started' && !hasStartedProgress(item.progress)) return false;
    if (filters.progress === 'not_started' && hasStartedProgress(item.progress)) return false;
    if (filters.progress === 'completed' && !isCompleted(item.progress)) return false;
    return true;
  });
}

export function sortOfflineItems(items: OfflineCatalogItem[], sortBy: string): OfflineCatalogItem[] {
  const sorted = [...items];
  const direction = sortBy.endsWith('_asc') || sortBy === 'title' || sortBy === 'author' ? 1 : -1;
  const key = sortBy.replace(/_asc$|_desc$/g, '');

  sorted.sort((a, b) => {
    let result = 0;
    switch (key) {
      case 'title':
        result = a.book.title.localeCompare(b.book.title, 'ru');
        break;
      case 'author':
        result = (getAuthors(a.book)[0] ?? '').localeCompare(getAuthors(b.book)[0] ?? '', 'ru');
        break;
      case 'year':
        result = (a.book.year ?? 0) - (b.book.year ?? 0);
        break;
      case 'size':
        result = (a.record.sizeBytes ?? 0) - (b.record.sizeBytes ?? 0);
        break;
      case 'format':
        result = getFormat(a).localeCompare(getFormat(b), 'ru');
        break;
      case 'progress':
        result = (a.progress?.fraction ?? 0) - (b.progress?.fraction ?? 0);
        break;
      case 'saved':
      default:
        result = (a.record.savedAt ?? 0) - (b.record.savedAt ?? 0);
        break;
    }

    return result * direction;
  });

  return sorted;
}

export function hasActiveOfflineFilters(filters: OfflineCatalogFilters): boolean {
  return Boolean(
    filters.query ||
    filters.format !== 'all' ||
    filters.genre !== 'all' ||
    filters.author !== 'all' ||
    filters.language !== 'all' ||
    filters.progress !== 'all',
  );
}

export function getOfflineProgressPercent(progress: OfflineProgressRecord | null): number | undefined {
  if (!progress || progress.isCompleted) return undefined;
  const fraction = progress.fraction ?? 0;
  if (fraction <= 0) return undefined;
  return Math.max(1, Math.min(100, Math.round(fraction * 100)));
}
