import { resolveBookMeta } from '@/offline/bookAssetResolver';
import type { Book, BookMaterial, BookSection } from '@/types';

export interface ReaderBootstrap {
  book: Book;
  materials: BookMaterial[];
}

export async function loadOfflineReaderBook(bookId: number): Promise<Book> {
  if (Number.isNaN(bookId)) {
    throw new Error('Book not found');
  }

  return resolveBookMeta(bookId);
}

export async function fetchOnlineReaderBootstrap(bookId: number): Promise<ReaderBootstrap | null> {
  const response = await fetch(`/api/books/${bookId}/reader`, { credentials: 'include' });
  if (!response.ok) {
    return null;
  }

  const data = await response.json();
  return {
    book: data.book,
    materials: data.materials ?? [],
  };
}

export async function fetchBookMaterials(bookId: number, signal?: AbortSignal): Promise<BookMaterial[]> {
  const response = await fetch(`/api/books/${bookId}/materials`, { signal });
  if (!response.ok) {
    throw new Error('Failed to load book materials');
  }

  const data = await response.json();
  return data.materials ?? [];
}

async function readMaterialError(response: Response): Promise<string> {
  const data = await response.json().catch(() => null);
  return data?.error ?? 'Ошибка сохранения';
}

export async function createBookMaterial(bookId: number, payload: Record<string, unknown> | FormData): Promise<BookMaterial> {
  const isFormData = payload instanceof FormData;
  const response = await fetch(`/api/books/${bookId}/materials`, {
    method: 'POST',
    headers: isFormData ? undefined : { 'Content-Type': 'application/json' },
    body: isFormData ? payload : JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await readMaterialError(response));
  }

  const data = await response.json();
  return data.material;
}

export async function updateBookMaterial(
  bookId: number,
  materialId: number,
  payload: Record<string, unknown>
): Promise<BookMaterial> {
  const response = await fetch(`/api/books/${bookId}/materials/${materialId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await readMaterialError(response));
  }

  const data = await response.json();
  return data.material;
}

export async function deleteBookMaterial(bookId: number, materialId: number): Promise<void> {
  const response = await fetch(`/api/books/${bookId}/materials/${materialId}`, { method: 'DELETE' });
  if (!response.ok) {
    throw new Error('Failed to delete material');
  }
}

export async function reorderBookMaterials(bookId: number, ids: number[]): Promise<void> {
  const response = await fetch(`/api/books/${bookId}/materials/reorder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });

  if (!response.ok) {
    throw new Error('Failed to reorder materials');
  }
}

export async function fetchBookSections(bookId: number): Promise<BookSection[]> {
  const response = await fetch(`/api/books/${bookId}/sections`);
  if (!response.ok) {
    throw new Error('Failed to load sections');
  }

  const data = await response.json();
  return data.sections ?? [];
}

export function getBookMaterialFileUrl(bookId: number, materialId: number): string {
  return `/api/books/${bookId}/materials/${materialId}/file`;
}
