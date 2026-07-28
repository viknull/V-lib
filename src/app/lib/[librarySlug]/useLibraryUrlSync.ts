import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useLibrariesStore } from '@/store/librariesStore';

interface UseLibraryUrlSyncParams {
  enabled: boolean;
  librarySlug: string;
  query: string;
  page: number;
  sortBy: string;
  genres: string[];
  authors: string[];
  series: string[];
  tags: string[];
}

export function useLibraryUrlSync({
  enabled,
  librarySlug,
  query,
  page,
  sortBy,
  genres,
  authors,
  series,
  tags,
}: UseLibraryUrlSyncParams): void {
  const router = useRouter();
  const pendingLibrarySlug = useLibrariesStore((state) => state.pendingSlug);
  const filtersKey = JSON.stringify([genres, authors, series, tags]);

  useEffect(() => {
    if (!enabled) return;
    // The previous catalog stays mounted while the next RSC payload loads.
    // Its URL-sync effect must not replace and cancel the pending navigation.
    if (pendingLibrarySlug && pendingLibrarySlug !== librarySlug) return;

    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (page > 1) params.set('page', String(page));
    if (sortBy !== 'year') params.set('sort', sortBy);
    genres.forEach((genre) => params.append('genres', genre));
    authors.forEach((author) => params.append('authors', author));
    series.forEach((seriesName) => params.append('series', seriesName));
    tags.forEach((tag) => params.append('tags', tag));

    const qs = params.toString();
    const newUrl = `/lib/${librarySlug}${qs ? '?' + qs : ''}`;
    const currentUrl = window.location.pathname + window.location.search;

    if (newUrl !== currentUrl) {
      router.replace(newUrl, { scroll: false });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, query, page, sortBy, filtersKey, librarySlug, pendingLibrarySlug]);
}
