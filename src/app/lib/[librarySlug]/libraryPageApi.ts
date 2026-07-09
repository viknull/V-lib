import type { Book } from '@/types';

export interface LibraryFiltersMetaResponse {
  genres: string[];
  genreGroups: { group: string; genres: string[] }[];
  authorCount: number;
  seriesCount: number;
  tagCount: number;
}

export interface LibraryBooksQuery {
  libraryId: number;
  q: string;
  page: number;
  limit: number;
  sortBy: string;
  genres: string[];
  authors: string[];
  series: string[];
  tags: string[];
}

export interface LibraryBooksResponse {
  books: Book[];
  total: number;
}

export async function fetchLibraryFilters(
  libraryId: number,
  signal?: AbortSignal,
): Promise<LibraryFiltersMetaResponse> {
  const response = await fetch(`/api/library/filters?libraryId=${libraryId}`, { signal });
  if (!response.ok) throw new Error('Failed to load filters');
  return response.json();
}

export async function fetchLibraryBooks(
  query: LibraryBooksQuery,
  signal?: AbortSignal,
): Promise<LibraryBooksResponse> {
  const params = new URLSearchParams({
    q: query.q,
    page: String(query.page),
    limit: String(query.limit),
    sortBy: query.sortBy,
    libraryId: String(query.libraryId),
  });

  query.genres.forEach((genre) => params.append('genres', genre));
  query.authors.forEach((author) => params.append('authors', author));
  query.series.forEach((series) => params.append('series', series));
  query.tags.forEach((tag) => params.append('tags', tag));

  const response = await fetch(`/api/books?${params}`, { signal });
  if (!response.ok) throw new Error('Failed to load books');
  return response.json();
}

export async function uploadBook(file: File, libraryId: number): Promise<Book> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('libraryId', String(libraryId));

  const response = await fetch('/api/books/upload', { method: 'POST', body: formData });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Upload failed');
  return data.book;
}

export async function deleteBook(bookId: number): Promise<void> {
  const response = await fetch(`/api/books/${bookId}`, { method: 'DELETE' });
  if (!response.ok) throw new Error('Failed to delete book');
}
