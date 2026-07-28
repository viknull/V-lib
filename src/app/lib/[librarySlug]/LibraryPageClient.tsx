'use client';

import { useEffect, useState, useCallback, useRef, type DragEvent, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { BookListItem } from '@/services/books/bookListDto';
import type { Library } from '@/types/library';
import BookCard from '@/components/BookCard';
import { useLibraryFiltersStore } from '@/store/libraryFiltersStore';
import { useLibrariesStore } from '@/store/librariesStore';
import { MdAddCircle, MdFolder } from 'react-icons/md';
import TopBar from '@/components/TopBar';
import BookListControls from '@/components/BookListControls';
import { usePageTitle } from '@/hooks/usePageTitle';
import { deleteBook, fetchLibraryFilters } from './libraryPageApi';
import { useLibraryBooksQuery } from './useLibraryBooksQuery';
import { useLibraryUpload } from './useLibraryUpload';
import { useLibraryUrlSync } from './useLibraryUrlSync';
import { LIBRARY_VIEW_MODE_STORAGE_KEY, useLibraryViewMode } from './useLibraryViewMode';

interface Toast {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
}
let toastCounter = 0;
const LIMIT = 42;

interface LibraryPageClientProps {
  librarySlug: string;
  library: Library;
  initialBooks: BookListItem[];
  initialTotal: number;
  initialNextCursor?: string;
  initialPreviousCursor?: string;
  initialPage: number;
  initialSortBy: string;
  initialViewMode: 'grid' | 'list';
  initialSearchQuery: string;
  initialFilters: {
    genres: string[];
    authors: string[];
    series: string[];
    tags: string[];
  };
}

export default function LibraryPageClient({
  librarySlug,
  library,
  initialBooks,
  initialTotal,
  initialNextCursor,
  initialPreviousCursor,
  initialPage,
  initialSortBy,
  initialViewMode,
  initialSearchQuery,
  initialFilters,
}: LibraryPageClientProps) {
  const router = useRouter();
  const pendingLibrarySlug = useLibrariesStore((state) => state.pendingSlug);

  const [dragOver, setDragOver] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [urlInitDone, setUrlInitDone] = useState(false);

  const [page, setPage] = useState(initialPage);
  const [isPageJumpOpen, setIsPageJumpOpen] = useState(false);
  const [pageJumpValue, setPageJumpValue] = useState(String(initialPage));
  const [pageJumpError, setPageJumpError] = useState<string | null>(null);
  const { viewMode, setViewMode } = useLibraryViewMode(initialViewMode);
  const [sortBy, setSortBy] = useState<string>(initialSortBy);
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialSearchQuery);

  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isFirstPageRender = useRef(true);
  const scrollRestored = useRef(false);

  const {
    selectedGenres,
    selectedAuthors,
    selectedSeries,
    selectedTags,
    filterVersion,
    hydrateFilters,
  } = useLibraryFiltersStore();

  usePageTitle(library.name);
  // Стабильный ключ для фильтров — примитив вместо массивов в deps
  const filtersKey = JSON.stringify([selectedGenres, selectedAuthors, selectedSeries, selectedTags]);

  const showToast = useCallback((message: string, type: Toast['type'] = 'info') => {
    const id = ++toastCounter;
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4000);
  }, []);

  const libraryId = library?.id ?? null;
  const {
    books,
    total,
    loading,
    showSkeleton,
    initialLoaded,
    reload,
    reloadKey,
  } = useLibraryBooksQuery({
    initialBooks,
    initialTotal,
    initialPage,
    initialNextCursor,
    initialPreviousCursor,
    initialIncludeDescription: initialViewMode === 'list',
    libraryId,
    urlReady: urlInitDone,
    page,
    filterVersion,
    sortBy,
    query: debouncedQuery,
    filtersKey,
    genres: selectedGenres,
    authors: selectedAuthors,
    series: selectedSeries,
    tags: selectedTags,
    limit: LIMIT,
    includeDescription: viewMode === 'list',
    showToast,
  });
  const { uploading, handleUpload } = useLibraryUpload({
    libraryId,
    onUploaded: reload,
    showToast,
  });
  useLibraryUrlSync({
    enabled: urlInitDone,
    librarySlug,
    query: debouncedQuery,
    page,
    sortBy,
    genres: selectedGenres,
    authors: selectedAuthors,
    series: selectedSeries,
    tags: selectedTags,
  });

  useEffect(() => {
    hydrateFilters(initialFilters.genres, initialFilters.authors, initialFilters.series, initialFilters.tags);
    setUrlInitDone(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Загрузка метаданных фильтров (жанры + счётчики) — один раз при смене библиотеки
  useEffect(() => {
    if (!libraryId) return;
    if (reloadKey === 0) return;
    const controller = new AbortController();
    fetchLibraryFilters(libraryId, controller.signal)
      .then(data => {
        if (!controller.signal.aborted) {
          useLibraryFiltersStore.getState().setFiltersMeta(
            data.genres || [],
            data.genreGroups || [],
            data.authorCount || 0,
            data.seriesCount || 0,
            data.tagCount || 0,
            libraryId,
          );
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [libraryId, reloadKey]);

  // Сброс страницы при смене фильтров/сортировки (только после первой загрузки)
  useEffect(() => {
    if (initialLoaded && page !== 1) setPage(1);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterVersion, sortBy]);

  // Scroll to top on page change (skip on initial mount — scroll restore handles that)
  useEffect(() => {
    if (isFirstPageRender.current) { isFirstPageRender.current = false; return; }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [page]);

  // Restore scroll after initial books load (back-navigation)
  // Only fires if handleBookClick set the intent flag before navigating away
  useEffect(() => {
    if (loading || !initialLoaded || scrollRestored.current) return;
    scrollRestored.current = true;
    const url = window.location.pathname + window.location.search;
    const intent = sessionStorage.getItem(`scroll_intent:${url}`);
    const saved = sessionStorage.getItem(`scroll:${url}`);
    if (!intent) return;
    sessionStorage.removeItem(`scroll_intent:${url}`);
    const y = parseInt(saved ?? '0', 10);
    if (y > 0) {
      let attempts = 0;
      const tryScroll = () => {
        window.scrollTo(0, y);
        if (window.scrollY < y - 50 && ++attempts < 15) {
          setTimeout(tryScroll, 50);
        }
      };
      setTimeout(tryScroll, 0);
    }
  }, [loading, initialLoaded]);

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    if (searchTimeout.current) clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(() => {
      setDebouncedQuery(value);
      setPage(1);
    }, 400);
  };

  const handleDelete = useCallback(async (bookId: number) => {
    if (!confirm('Удалить эту книгу?')) return;
    try {
      await deleteBook(bookId);
      showToast('Книга удалена', 'success');
      reload();
    } catch {
      showToast('Не удалось удалить книгу', 'error');
    }
  }, [reload, showToast]);

  const handleBookClick = useCallback(() => {
    const url = window.location.pathname + window.location.search;
    sessionStorage.setItem(`scroll:${url}`, String(window.scrollY));
    sessionStorage.setItem(`scroll_intent:${url}`, '1');
  }, []);

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => { e.preventDefault(); setDragOver(true); };
  const handleDragLeave = () => setDragOver(false);
  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault(); setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleUpload(file);
  };

  const totalPages = Math.ceil(total / LIMIT);
  const openPageJump = () => {
    setPageJumpValue(String(page));
    setPageJumpError(null);
    setIsPageJumpOpen(true);
  };
  const handlePageJump = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const targetPage = Number(pageJumpValue);
    if (!Number.isInteger(targetPage) || targetPage < 1 || targetPage > totalPages) {
      setPageJumpError(`Укажите страницу от 1 до ${totalPages}`);
      return;
    }
    setPage(targetPage);
    setIsPageJumpOpen(false);
  };
  const hasFilters = selectedGenres.length > 0 || selectedAuthors.length > 0 || selectedSeries.length > 0 || selectedTags.length > 0;
  const isLibrarySwitchPending = pendingLibrarySlug != null && pendingLibrarySlug !== librarySlug;
  const displaySkeleton = showSkeleton || isLibrarySwitchPending;

  if (!library) {
    return (
      <div className="min-h-full">
        <div className="mb-6">
          <div className="h-9 w-64 bg-base-300 rounded mb-2" />
          <div className="h-5 w-32 bg-base-300 rounded" />
        </div>
        <div className="h-12 w-full bg-base-300 rounded mb-6" />
        <div className="grid grid-cols-3 md:grid-cols-5 xl:grid-cols-7 gap-2">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="aspect-[2/3] bg-base-300 rounded" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      aria-busy={displaySkeleton}
      className={`relative min-h-full transition-colors ${dragOver ? 'ring-4 ring-primary ring-inset bg-primary/5' : ''}`}
    >
      {dragOver && (
        <div className="absolute inset-0 z-50 flex items-center justify-center pointer-events-none">
          <div className="text-2xl font-bold text-primary bg-base-100 px-8 py-4 rounded-xl shadow-lg">
            Перетащите файл для загрузки
          </div>
        </div>
      )}

      <div className="toast toast-top toast-end z-50">
        {toasts.map((t) => (
          <div key={t.id} className={`alert alert-${t.type} shadow-lg`}><span>{t.message}</span></div>
        ))}
      </div>

      {/* Заголовок */}
      <TopBar>
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-3xl shrink-0">{library?.icon}</span>
          <h1 className="text-2xl font-bold truncate min-w-0">{library?.name}</h1>
        </div>
      </TopBar>
      {/* Панель действий */}
      <BookListControls
        className="mb-2"
        searchQuery={searchQuery}
        onSearchChange={handleSearchChange}
        sortBy={sortBy}
        onSortChange={setSortBy}
        sortStorageKey="library_sortBy"
        sortGroups={[
          { base: 'year',      desc: 'year',      asc: 'year_asc',      label: 'Год выхода' },
          { base: 'title',     desc: 'title_desc', asc: 'title',        label: 'Название' },
          { base: 'author',    desc: 'author_desc', asc: 'author',      label: 'Автор' },
          { base: 'rating',    desc: 'rating',      asc: 'rating_asc',  label: 'Рейтинг' },
          { base: 'dateAdded', desc: 'dateAdded', asc: 'dateAdded_asc', label: 'Дата добавления' },
        ]}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        viewModeStorageKey={LIBRARY_VIEW_MODE_STORAGE_KEY}
        leading={
          <>
            <label className="btn btn-primary">
              {uploading ? <span className="loading loading-spinner" /> : <MdAddCircle className="mr-1" />}
              Загрузить книгу
              <input
                type="file"
                accept=".epub,.fb2,.fbz,.pdf,.mobi,.azw,.azw3,.cbz,.txt,.md"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) handleUpload(f); }}
                className="hidden"
                disabled={uploading}
              />
            </label>
            <button
              className="btn btn-outline gap-2"
              onClick={() => router.push(`/lib/${librarySlug}/folders`)}
            >
              <MdFolder size={18} />
              Папки
            </button>
          </>
        }
      />

      <p className="text-sm text-base-content/60 mb-2">
        {total} книг{total === 1 ? 'а' : total < 5 ? 'и' : ''}
      </p>

      {/* Книги */}
      {displaySkeleton ? (
        /* Skeleton при первой загрузке и при переключении страниц */
        viewMode === 'grid' ? (
          <div className="grid grid-cols-3 md:grid-cols-5 xl:grid-cols-7 gap-2">
            {Array.from({ length: 10 }).map((_, i) => (
              <div key={i}>
                <div className="aspect-[2/3] bg-base-300 rounded" />
                <div className="p-2.5 space-y-2">
                  <div className="h-4 bg-base-300 rounded w-full" />
                  <div className="h-3 bg-base-300 rounded w-2/3" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-2">
            {Array.from({ length: 10 }).map((_, i) => (
              <div key={i} className="flex gap-4 p-3 bg-base-300 rounded h-20" />
            ))}
          </div>
        )
      ) : books.length === 0 ? (
        <div className="text-center py-20 bg-base-100 rounded-lg">
          <div className="text-6xl mb-4">📚</div>
          <h2 className="text-2xl font-bold mb-2">{searchQuery || hasFilters ? 'Ничего не найдено' : 'Нет книг'}</h2>
          <p className="text-base-content/70 mb-4">
            {searchQuery || hasFilters ? 'Попробуйте изменить параметры поиска' : 'Загрузите первую книгу в эту библиотеку'}
          </p>
        </div>
      ) : (
        <>
          <div>
            <div>
              {viewMode === 'grid' && (
                <div className="grid grid-cols-3 md:grid-cols-5 xl:grid-cols-7 gap-2">
                  {books.map((book, index) => (
                    <BookCard key={book.id} book={book} viewMode="grid"
                      href={`/lib/${librarySlug}/book/${book.id}`}
                      onClick={handleBookClick}
                      onDelete={handleDelete}
                      bookmarkStatus={book.readingListStatus ?? null}
                      coverLoadingStrategy={index === 0 ? 'priority' : index < 7 ? 'eager' : 'queued'}
                    />
                  ))}
                </div>
              )}
              {viewMode === 'list' && (
                <div className="space-y-2">
                  {books.map((book, index) => (
                    <BookCard key={book.id} book={book} viewMode="list"
                      href={`/lib/${librarySlug}/book/${book.id}`}
                      onClick={handleBookClick}
                      onDelete={handleDelete}
                      bookmarkStatus={book.readingListStatus ?? null}
                      coverLoadingStrategy={index === 0 ? 'priority' : index < 4 ? 'eager' : 'queued'}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
          {totalPages > 1 && (
            <div className="flex justify-center mt-8">
              <div className="join">
                <button className="join-item btn btn-sm" disabled={page === 1} onClick={() => setPage(1)}>«</button>
                <button className="join-item btn btn-sm" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>‹</button>
                {(() => {
                  const pages: (number | '...')[] = [];
                  if (totalPages <= 7) {
                    for (let i = 1; i <= totalPages; i++) pages.push(i);
                  } else {
                    pages.push(1);
                    if (page > 3) pages.push('...');
                    for (let i = Math.max(2, page - 1); i <= Math.min(totalPages - 1, page + 1); i++) pages.push(i);
                    if (page < totalPages - 2) pages.push('...');
                    pages.push(totalPages);
                  }
                  return pages.map((p, idx) =>
                    p === '...' ? (
                      <button
                        key={`dots-${idx}`}
                        type="button"
                        className="join-item btn btn-sm"
                        aria-label="Перейти к указанной странице"
                        title="Перейти к странице"
                        onClick={openPageJump}
                      >
                        …
                      </button>
                    ) : (
                      <button
                        key={p}
                        className={`join-item btn btn-sm ${p === page ? 'btn-primary font-semibold' : ''}`}
                        aria-current={p === page ? 'page' : undefined}
                        onClick={() => setPage(p)}
                      >
                        {p}
                      </button>
                    )
                  );
                })()}
                <button className="join-item btn btn-sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>›</button>
                <button className="join-item btn btn-sm" disabled={page >= totalPages} onClick={() => setPage(totalPages)}>»</button>
              </div>
            </div>
          )}
        </>
      )}

      {isPageJumpOpen && (
        <div className="modal modal-open z-[70]" role="dialog" aria-modal="true" aria-labelledby="page-jump-title">
          <button
            type="button"
            className="modal-backdrop cursor-default"
            aria-label="Закрыть"
            onClick={() => setIsPageJumpOpen(false)}
          />
          <form className="modal-box max-w-sm" onSubmit={handlePageJump}>
            <h2 id="page-jump-title" className="text-lg font-bold">Перейти к странице</h2>
            <p className="mt-2 text-sm text-base-content/60">Введите номер от 1 до {totalPages}.</p>
            <label className="mt-4 flex flex-col gap-1.5">
              <span className="text-sm font-medium">Номер страницы</span>
              <input
                autoFocus
                type="number"
                inputMode="numeric"
                min={1}
                max={totalPages}
                step={1}
                required
                className="input w-full"
                value={pageJumpValue}
                onChange={(event) => {
                  setPageJumpValue(event.target.value);
                  setPageJumpError(null);
                }}
              />
            </label>
            {pageJumpError && <p className="mt-2 text-sm text-error" role="alert">{pageJumpError}</p>}
            <div className="modal-action">
              <button type="button" className="btn btn-ghost" onClick={() => setIsPageJumpOpen(false)}>Отмена</button>
              <button type="submit" className="btn btn-primary">Перейти</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
