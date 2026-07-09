import type { Category } from '@/types/library';

export async function fetchBookCategoryIds(bookId: number): Promise<number[]> {
  const response = await fetch(`/api/books/${bookId}/categories`);
  if (!response.ok) {
    return [];
  }

  const data = await response.json();
  return data.categoryIds || [];
}

export async function fetchLibraryCategories(libraryId: number): Promise<Category[]> {
  const response = await fetch(`/api/categories?libraryId=${libraryId}&tree=false`);
  if (!response.ok) {
    throw new Error('Failed to load categories');
  }

  const data = await response.json();
  return data.categories || [];
}

export async function fetchLibraryGenreGroups(libraryId: number): Promise<{ group: string; genres: string[] }[]> {
  const response = await fetch(`/api/library/filters?libraryId=${libraryId}`);
  if (!response.ok) {
    throw new Error('Failed to load genres');
  }

  const data = await response.json();
  return data.genreGroups || [];
}

export async function fetchBookDetails(bookId: number): Promise<unknown> {
  const response = await fetch(`/api/books/${bookId}/details`);
  if (!response.ok) {
    throw new Error('Failed to load book details');
  }

  return response.json();
}
