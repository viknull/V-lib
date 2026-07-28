import type { Book, BookSection } from '@/types';
import {
  getOfflineBook,
  getOfflineBookFile,
  getOfflineProgress,
  getOfflineSections,
  saveOfflineProgress,
} from './offlineBookStore';
import type { OfflineProgressInput, OfflineProgressRecord } from './types';

function getFormat(book: Book, override?: string): string {
  return (override || book.primaryFormat || book.formats?.[0] || 'bin').toLowerCase();
}

function mimeForFormat(format: string): string {
  const mimeTypes: Record<string, string> = {
    epub: 'application/epub+zip',
    fb2: 'application/x-fictionbook+xml',
    fbz: 'application/x-fictionbook+xml',
    pdf: 'application/pdf',
    mobi: 'application/x-mobipocket-ebook',
    azw3: 'application/vnd.amazon.mobi8-ebook',
    cbz: 'application/vnd.comicbook+zip',
    txt: 'text/plain',
    md: 'text/markdown',
    djvu: 'image/vnd.djvu',
  };
  return mimeTypes[format] || 'application/octet-stream';
}

export async function resolveBookMeta(bookId: number): Promise<Book> {
  const offline = await getOfflineBook(bookId);
  if (offline?.isComplete) return offline.book;

  const response = await fetch(`/api/books/${bookId}`, { credentials: 'include' });
  if (!response.ok) throw new Error('Book not found');
  const data = await response.json();
  return data.book as Book;
}

export async function resolveBookSections(bookId: number): Promise<BookSection[] | null> {
  const offline = await getOfflineSections(bookId);
  if (offline) return offline;

  const response = await fetch(`/api/books/${bookId}/sections`, { credentials: 'include' });
  if (!response.ok) return null;
  const data = await response.json();
  return data.sections ?? null;
}

export async function resolveBookBlob(book: Book, formatOverride?: string): Promise<Blob> {
  const bookId = book.id;
  if (!bookId) throw new Error('Book id is required');

  const format = getFormat(book, formatOverride);
  const offlineFile = await getOfflineBookFile(bookId, format, !formatOverride);
  if (offlineFile) return offlineFile.blob;

  const fileUrl = `/api/books/${bookId}/file${formatOverride ? `?format=${encodeURIComponent(formatOverride.toLowerCase())}` : ''}`;
  const response = await fetch(fileUrl, { credentials: 'include' });
  if (!response.ok) throw new Error('Failed to load book file');
  return response.blob();
}

export async function resolveBookArrayBuffer(book: Book, formatOverride?: string): Promise<ArrayBuffer> {
  const blob = await resolveBookBlob(book, formatOverride);
  return blob.arrayBuffer();
}

export async function resolveBookFile(book: Book, formatOverride?: string): Promise<File> {
  const blob = await resolveBookBlob(book, formatOverride);
  const format = getFormat(book, formatOverride);
  return new File([blob], `${book.id}.${format}`, {
    type: blob.type || mimeForFormat(format),
  });
}

export async function resolveReadingProgress(bookId: number): Promise<OfflineProgressRecord | OfflineProgressInput | null> {
  const offline = await getOfflineProgress(bookId);
  // A dirty local position has not reached the server yet and is necessarily
  // the authoritative copy. A clean copy may be stale after reading on a
  // different device, so refresh it while online.
  if (offline?.dirty || (typeof navigator !== 'undefined' && !navigator.onLine)) return offline;

  try {
    const response = await fetch(`/api/books/${bookId}/progress`, { credentials: 'include' });
    if (!response.ok) return offline;
    const data = await response.json();
    if (!data.progress) return offline;
    return await saveOfflineProgress(bookId, data.progress as OfflineProgressInput, false);
  } catch {
    return offline;
  }
}
