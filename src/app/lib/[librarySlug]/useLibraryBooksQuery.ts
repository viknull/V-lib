import { useCallback, useEffect, useRef, useState } from 'react';
import type { Book } from '@/types';
import { fetchLibraryBooks } from './libraryPageApi';

type ToastType = 'success' | 'error' | 'info';

interface UseLibraryBooksQueryParams {
  initialBooks: Book[];
  initialTotal: number;
  libraryId: number | null;
  urlReady: boolean;
  page: number;
  filterVersion: number;
  sortBy: string;
  query: string;
  filtersKey: string;
  genres: string[];
  authors: string[];
  series: string[];
  tags: string[];
  limit: number;
  showToast: (message: string, type?: ToastType) => void;
}

export function useLibraryBooksQuery({
  initialBooks,
  initialTotal,
  libraryId,
  urlReady,
  page,
  filterVersion,
  sortBy,
  query,
  filtersKey,
  genres,
  authors,
  series,
  tags,
  limit,
  showToast,
}: UseLibraryBooksQueryParams) {
  const [books, setBooks] = useState<Book[]>(initialBooks);
  const [total, setTotal] = useState(initialTotal);
  const [loading, setLoading] = useState(false);
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [initialLoaded, setInitialLoaded] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const skipNextFetchRef = useRef(true);

  const reload = useCallback(() => setReloadKey((key) => key + 1), []);

  useEffect(() => {
    if (!libraryId || !urlReady) return;
    if (skipNextFetchRef.current) {
      skipNextFetchRef.current = false;
      return;
    }

    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;

    setLoading(true);
    fetchLibraryBooks({
      libraryId,
      q: query,
      page,
      limit,
      sortBy,
      genres,
      authors,
      series,
      tags,
    }, controller.signal)
      .then(data => {
        if (!controller.signal.aborted) {
          setBooks(data.books || []);
          setTotal(data.total || 0);
          setInitialLoaded(true);
          setLoading(false);
        }
      })
      .catch(error => {
        if ((error as Error).name === 'AbortError') return;
        if (!controller.signal.aborted) {
          showToast('Не удалось загрузить книги', 'error');
          setLoading(false);
        }
      });

    return () => controller.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [libraryId, urlReady, page, filterVersion, sortBy, query, filtersKey, reloadKey]);

  useEffect(() => {
    if (!loading) { setShowSkeleton(false); return; }
    if (!initialLoaded) { setShowSkeleton(true); return; }
    const timer = setTimeout(() => setShowSkeleton(true), 500);
    return () => clearTimeout(timer);
  }, [loading, initialLoaded]);

  return {
    books,
    total,
    loading,
    showSkeleton,
    initialLoaded,
    reload,
    reloadKey,
  };
}
