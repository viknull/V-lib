import type { Book } from '@/types';
import type { Category, FolderItem } from '@/types/library';

export interface FolderBrowseResult {
  folders: FolderItem[];
  books: Book[];
  booksTotal: number;
}

export interface UncategorizedBooksResult {
  books: Book[];
  total: number;
}

export async function fetchFlatCategories(libraryId: number): Promise<Category[]> {
  const response = await fetch(`/api/categories?libraryId=${libraryId}&tree=false`);
  if (!response.ok) {
    throw new Error('Failed to load categories');
  }

  const data = await response.json();
  return data.categories || [];
}

export async function fetchRootFolders(libraryId: number): Promise<FolderItem[]> {
  const response = await fetch(`/api/folders?libraryId=${libraryId}&categoryId=null`);
  if (!response.ok) {
    throw new Error('Failed to load folders');
  }

  const data = await response.json();
  return data.folders || [];
}

export async function fetchFolderBrowse(args: {
  libraryId: number;
  categoryId: string;
  page: number;
  limit: number;
  q: string;
  sortBy: string;
}): Promise<FolderBrowseResult> {
  const params = new URLSearchParams({
    libraryId: String(args.libraryId),
    categoryId: args.categoryId,
    page: String(args.page),
    limit: String(args.limit),
    q: args.q,
    sortBy: args.sortBy,
  });

  const response = await fetch(`/api/folders?${params}`);
  if (!response.ok) {
    throw new Error('Failed to load folder books');
  }

  const data = await response.json();
  return {
    folders: data.folders || [],
    books: data.books || [],
    booksTotal: data.booksTotal || 0,
  };
}

export async function fetchUncategorizedBooks(args: {
  libraryId: number;
  page: number;
  limit: number;
  q: string;
  sortBy: string;
}): Promise<UncategorizedBooksResult> {
  const params = new URLSearchParams({
    libraryId: String(args.libraryId),
    uncategorized: 'true',
    page: String(args.page),
    limit: String(args.limit),
    q: args.q,
    sortBy: args.sortBy,
  });

  const response = await fetch(`/api/books?${params}`);
  if (!response.ok) {
    throw new Error('Failed to load uncategorized books');
  }

  const data = await response.json();
  return {
    books: data.books || [],
    total: data.total || 0,
  };
}

export function buildBreadcrumbs(category: Category | null, categories: Category[]): Category[] {
  const breadcrumbs: Category[] = [];
  let node = category;

  while (node) {
    breadcrumbs.unshift(node);
    node = node.parentId ? categories.find((item) => item.id === node?.parentId) ?? null : null;
  }

  return breadcrumbs;
}
