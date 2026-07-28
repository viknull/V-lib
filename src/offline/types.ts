import type { Book, BookSection } from '@/types';

export interface OfflineBookRecord {
  bookId: number;
  book: Book;
  primaryFormat?: string;
  formats?: string[];
  coverBlob?: Blob | null;
  savedAt: number;
  updatedAt: number;
  sizeBytes: number;
  isComplete: boolean;
}

export interface OfflineBookFileRecord {
  key: string;
  bookId: number;
  format: string;
  blob: Blob;
  sizeBytes: number;
  mimeType: string;
  savedAt: number;
  /** Version of transformations applied before persisting the book payload. */
  contentVersion?: number;
}

export interface OfflineBookSectionsRecord {
  bookId: number;
  sections: BookSection[];
  savedAt: number;
}

export interface OfflineProgressRecord {
  bookId: number;
  cfi?: string;
  locationCfi?: string;
  sectionId?: number;
  sectionIndex?: number;
  sectionHref?: string;
  fraction?: number;
  scrollPosition?: number;
  isCompleted?: boolean;
  updatedAt: number;
  dirty: boolean;
}

export type OfflineProgressInput = Partial<Omit<
  OfflineProgressRecord,
  'bookId' | 'updatedAt' | 'dirty'
>>;

export type SyncQueueType = 'progress';

export interface SyncQueueRecord {
  id?: number;
  type: SyncQueueType;
  bookId: number;
  payload: unknown;
  createdAt: number;
  updatedAt: number;
  attemptCount: number;
  lastError?: string;
}

export interface OfflineSaveResult {
  bookId: number;
  sizeBytes: number;
  savedAt: number;
}
