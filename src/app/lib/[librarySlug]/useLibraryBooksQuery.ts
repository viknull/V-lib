import { useCallback, useEffect, useRef, useState } from 'react';
import type { BookListItem } from '@/services/books/bookListDto';
import { fetchLibraryBooks } from './libraryPageApi';

type ToastType = 'success' | 'error' | 'info';

interface UseLibraryBooksQueryParams {
  initialBooks: BookListItem[];
  initialTotal: number;
  initialPage: number;
  initialNextCursor?: string;
  initialPreviousCursor?: string;
  /** Whether the SSR payload already contains list-mode annotation previews. */
  initialIncludeDescription: boolean;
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
  includeDescription: boolean;
  showToast: (message: string, type?: ToastType) => void;
}

export function useLibraryBooksQuery({
  initialBooks,
  initialTotal,
  initialPage,
  initialNextCursor,
  initialPreviousCursor,
  initialIncludeDescription,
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
  includeDescription,
  showToast,
}: UseLibraryBooksQueryParams) {
  const [books, setBooks] = useState<BookListItem[]>(initialBooks);
  const [total, setTotal] = useState(initialTotal);
  const [loading, setLoading] = useState(false);
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [initialLoaded, setInitialLoaded] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const initialRequestPendingRef = useRef(true);
  const requestSequenceRef = useRef(0);
  const cursorStateRef = useRef<{
    contextKey: string;
    byTargetPage: Map<number, string>;
  }>({
    contextKey: JSON.stringify([libraryId, sortBy, query, filtersKey, limit, includeDescription, 0]),
    byTargetPage: new Map([
      ...(initialNextCursor ? [[initialPage + 1, initialNextCursor] as const] : []),
      ...(initialPreviousCursor && initialPage > 1 ? [[initialPage - 1, initialPreviousCursor] as const] : []),
    ]),
  });

  const reload = useCallback(() => setReloadKey((key) => key + 1), []);

  useEffect(() => {
    if (!libraryId || !urlReady) return;
    if (initialRequestPendingRef.current) {
      initialRequestPendingRef.current = false;
      // The cookie-based SSR mode can differ from localStorage while the
      // client hydrates. Reuse the initial RSC snapshot only when it has the
      // same projection as the current view; otherwise fetch annotations now.
      if (includeDescription === initialIncludeDescription) return;
    }

    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;
    const requestSequence = ++requestSequenceRef.current;

    setLoading(true);
    const contextKey = JSON.stringify([
      libraryId,
      sortBy,
      query,
      filtersKey,
      limit,
      includeDescription,
      reloadKey,
    ]);
    if (cursorStateRef.current.contextKey !== contextKey) {
      cursorStateRef.current.contextKey = contextKey;
      cursorStateRef.current.byTargetPage.clear();
    }
    const cursor = cursorStateRef.current.byTargetPage.get(page);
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
      cursor,
      includeDescription,
    }, controller.signal)
      .then(data => {
        // Aborting a fetch is best effort. A completed grid request must not
        // overwrite a later list response that contains annotations.
        if (!controller.signal.aborted && requestSequence === requestSequenceRef.current) {
          setBooks(data.books || []);
          setTotal(data.total || 0);
          if (data.nextCursor) cursorStateRef.current.byTargetPage.set(page + 1, data.nextCursor);
          else cursorStateRef.current.byTargetPage.delete(page + 1);
          if (data.previousCursor && page > 1) {
            cursorStateRef.current.byTargetPage.set(page - 1, data.previousCursor);
          } else {
            cursorStateRef.current.byTargetPage.delete(page - 1);
          }
          setInitialLoaded(true);
          setLoading(false);
        }
      })
      .catch(error => {
        if ((error as Error).name === 'AbortError') return;
        if (!controller.signal.aborted && requestSequence === requestSequenceRef.current) {
          showToast('Не удалось загрузить книги', 'error');
          setLoading(false);
        }
      });

    return () => controller.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [libraryId, urlReady, page, filterVersion, sortBy, query, filtersKey, includeDescription, reloadKey]);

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
