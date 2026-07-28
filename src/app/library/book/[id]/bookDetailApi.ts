import type { Book, BookRatingDetails, BookReviewPage, BookSection } from '@/types';
import { resolveBookMeta, resolveBookSections, resolveReadingProgress } from '@/offline/bookAssetResolver';

export interface CoverVariant {
  url: string;
  label: string;
}

export interface BookDetailBootstrap {
  book: Book | null;
  sections: BookSection[];
  coverVariants: CoverVariant[];
  readingProgress: { fraction: number; isCompleted: boolean } | null;
}

async function fetchCoverVariants(bookId: number): Promise<CoverVariant[]> {
  const response = await fetch(`/api/books/${bookId}/covers`);
  if (!response.ok) {
    return [];
  }

  const data = await response.json();
  return data.variants ?? [];
}

export async function fetchBookDetailBootstrap(bookId: number): Promise<BookDetailBootstrap> {
  const [book, sections, coverVariants, progress] = await Promise.all([
    resolveBookMeta(bookId).catch(() => null),
    resolveBookSections(bookId).then((items) => items ?? []).catch(() => []),
    fetchCoverVariants(bookId).catch(() => []),
    resolveReadingProgress(bookId).catch(() => null),
  ]);

  return {
    book,
    sections,
    coverVariants,
    readingProgress: progress
      ? { fraction: progress.fraction ?? 0, isCompleted: Boolean(progress.isCompleted) }
      : null,
  };
}

export async function deleteBook(bookId: number): Promise<void> {
  const response = await fetch(`/api/books/${bookId}`, { method: 'DELETE' });
  if (!response.ok) {
    throw new Error('Delete failed');
  }
}

export async function updateBook(bookId: number, updates: Partial<Book>): Promise<Book> {
  const response = await fetch(`/api/books/${bookId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });

  if (!response.ok) {
    throw new Error('Save failed');
  }

  const data = await response.json();
  return data.book;
}

export async function fetchBookReviews(
  bookId: number,
  offset = 0,
  limit = 20,
): Promise<BookReviewPage> {
  const params = new URLSearchParams({
    offset: String(offset),
    limit: String(limit),
  });
  const response = await fetch(`/api/books/${bookId}/reviews?${params}`);
  if (!response.ok) {
    throw new Error('Reviews request failed');
  }

  return response.json() as Promise<BookReviewPage>;
}

export async function fetchBookRatingDetails(bookId: number): Promise<BookRatingDetails> {
  const response = await fetch(`/api/books/${bookId}/rating`);
  if (!response.ok) {
    throw new Error('Rating details request failed');
  }
  return response.json() as Promise<BookRatingDetails>;
}
