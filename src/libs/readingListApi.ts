import type { Book, ReadingListStatus } from '@/types';

export interface ReadingListBook extends Book {
  readingListStatus: ReadingListStatus;
  readingListUpdatedAt: number;
  readingProgress: {
    fraction: number;
    sectionIndex?: number;
    lastReadAt?: string;
    isCompleted: boolean;
  } | null;
}

export interface ReadingListQuery {
  page?: number;
  limit?: number;
  sortBy?: string;
  q?: string;
  status?: ReadingListStatus;
}

export interface ReadingListResult {
  books: ReadingListBook[];
  total: number;
}

export async function fetchReadingList(query: ReadingListQuery = {}, signal?: AbortSignal): Promise<ReadingListResult> {
  const params = new URLSearchParams();

  if (query.page != null) params.set('page', String(query.page));
  if (query.limit != null) params.set('limit', String(query.limit));
  if (query.sortBy) params.set('sortBy', query.sortBy);
  if (query.q) params.set('q', query.q);
  if (query.status) params.set('status', query.status);

  const queryString = params.toString();
  const response = await fetch(`/api/reading-list${queryString ? `?${queryString}` : ''}`, { signal });
  if (!response.ok) {
    throw new Error('Failed to load reading list');
  }

  const data = await response.json();
  return {
    books: data.books ?? [],
    total: data.total ?? 0,
  };
}

export async function fetchReadingListStatus(bookId: number): Promise<ReadingListStatus | null> {
  const response = await fetch(`/api/reading-list/${bookId}`);
  if (!response.ok) {
    return null;
  }

  const data = await response.json();
  return data.status ?? null;
}

export async function saveReadingListStatus(bookId: number, status: ReadingListStatus): Promise<void> {
  const response = await fetch('/api/reading-list', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookId, status }),
  });

  if (!response.ok) {
    throw new Error('Failed to set reading list status');
  }
}

export async function deleteReadingListStatus(bookId: number): Promise<void> {
  const response = await fetch(`/api/reading-list/${bookId}`, { method: 'DELETE' });
  if (!response.ok) {
    throw new Error('Failed to remove reading list status');
  }
}
