import type { Book, ReadingListStatus } from '@/types';
import { collapseMetadataText, decodeHtmlEntities } from '@/services/metadata/metadataNormalizer';

/** Compact representation used by catalog cards and the books list API. */
export interface BookListItem {
  id: number;
  title: string;
  author?: string;
  authors?: string[];
  year?: number;
  description?: string;
  language?: string;
  series?: string;
  seriesIndex?: number;
  pages?: number;
  rating?: number;
  genres?: string[];
  tags?: string[];
  primaryFormat?: Book['primaryFormat'];
  dateAdded?: number;
  createdAt?: number;
  updatedAt?: number;
  readingListStatus?: ReadingListStatus | null;
}

// Five desktop lines need a materially larger source preview than the compact
// grid/list snippet used before. This projection is requested only for list
// mode, so it does not increase the initial grid RSC payload.
const DESCRIPTION_PREVIEW_CHARS = 560;

export interface BookListItemOptions {
  includeDescription?: boolean;
}

function descriptionPreview(value: string | undefined): string | undefined {
  if (!value) return undefined;
  // Annotations from INPX and FB2 are often HTML fragments. List cards must
  // receive a compact, readable text preview rather than a mixture of tags,
  // entities and collapsed paragraph boundaries.
  const normalized = collapseMetadataText(
    decodeHtmlEntities(
      value
        .replace(/<(script|style|iframe|object|embed|svg|math|form)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
        .replace(/<br\s*\/?\s*>/gi, ' ')
        .replace(/<\/(?:p|div|li|h[1-6]|blockquote|tr)>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        // The SQL projection is deliberately bounded. Do not expose the
        // beginning of a tag/entity when that boundary falls inside it.
        .replace(/<[^>]*$/g, ' ')
        .replace(/&(?:#x?[0-9a-f]*|[a-z]*)$/i, ' '),
    ),
  );
  if (!normalized) return undefined;
  if (normalized.length <= DESCRIPTION_PREVIEW_CHARS) return normalized;
  return `${normalized.slice(0, DESCRIPTION_PREVIEW_CHARS).trimEnd()}…`;
}

export function toBookListItem(
  book: Book,
  { includeDescription = true }: BookListItemOptions = {},
): BookListItem {
  if (book.id == null) throw new Error('Catalog row is missing book id');
  const result: BookListItem = {
    id: book.id,
    title: book.title,
    author: book.author,
    authors: book.authors,
    year: book.year,
    language: book.language,
    series: book.series,
    seriesIndex: book.seriesIndex,
    pages: book.pages,
    rating: book.rating,
    genres: book.genres?.slice(0, 4),
    tags: book.tags?.slice(0, 7),
    primaryFormat: book.primaryFormat,
    dateAdded: book.dateAdded,
    createdAt: book.createdAt,
    updatedAt: book.updatedAt,
    readingListStatus: book.readingListStatus ?? null,
  };
  if (includeDescription) result.description = descriptionPreview(book.description);
  return result;
}
