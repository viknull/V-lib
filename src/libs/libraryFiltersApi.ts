export type LibraryFilterSearchType = 'authors' | 'series' | 'tags';

export async function searchLibraryFilterItems(args: {
  type: LibraryFilterSearchType;
  query: string;
  libraryId?: number;
  signal?: AbortSignal;
}): Promise<string[]> {
  const params = new URLSearchParams({ type: args.type, q: args.query });
  if (args.libraryId != null) {
    params.set('libraryId', String(args.libraryId));
  }

  const response = await fetch(`/api/library/filters/search?${params}`, { signal: args.signal });
  if (!response.ok) {
    throw new Error('Failed to search filters');
  }

  const data = await response.json();
  return data.items || [];
}
