'use client';

import { useEffect, useState, useCallback, useRef, DragEvent } from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { Book } from '@/types';
import BookCard from '@/components/BookCard';
import { useLibraryFiltersStore } from '@/store/libraryFiltersStore';
import { useLibrariesStore } from '@/store/librariesStore';
import { MdAddCircle, MdFolder } from 'react-icons/md';
import TopBar from '@/components/TopBar';
import BookListControls from '@/components/BookListControls';
import { useReadingListStore } from '@/store/readingListStore';
import { usePageTitle } from '@/hooks/usePageTitle';

interface Toast {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
}
let toastCounter = 0;

export default function LibrarySlugPage() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const librarySlug = pathname.match(/^\/lib\/([^/]+)/)?.[1] ?? '';

  // key-reset: полный сброс при смене библиотеки
  return <LibraryPageInner key={librarySlug} librarySlug={librarySlug} searchParams={searchParams} />;
}

function LibraryPageInner({
  librarySlug,
  searchParams,
}: {
  librarySlug: string;
  searchParams: ReturnType<typeof useSearchParams>;
}) {
  const router = useRouter();

  const { libraries, loaded, fetchLibraries } = useLibrariesStore();
  const library = loaded ? libraries.find((l) => l.slug === librarySlug) ?? null : null;

  const [books, setBooks] = useState<Book[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [showSkeleton, setShowSkeleton] = useState(true); // show immediately on first load
  const [initialLoaded, setInitialLoaded] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [urlInitDone, setUrlInitDone] = useState(false);

  // Инициализируем state из URL-параметров (для восстановления и шаринга)
  const [page, setPage] = useState(() => {
    const p = searchParams.get('page');
    return p ? Math.max(1, parseInt(p, 10)) : 1;
  });
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => {
    if (typeof window === 'undefined') return 'grid';
    return (localStorage.getItem('library_viewMode') as 'grid' | 'list') ?? 'grid';
  });
  const [sortBy, setSortBy] = useState<string>(() => {
    const urlSort = searchParams.get('sort');
    if (urlSort) return urlSort;
    if (typeof window === 'undefined') return 'year';
    return localStorage.getItem('library_sortBy') ?? 'year';
  });
  const initQuery = searchParams.get('q') ?? '';
  const [searchQuery, setSearchQuery] = useState(initQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initQuery);

  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const isFirstPageRender = useRef(true);
  const scrollRestored = useRef(false);
  const LIMIT = 100;

  const {
    selectedGenres,
    selectedAuthors,
    selectedSeries,
    selectedTags,
    filterVersion,
    setFiltersMeta,
    setAllFilters,
    resetFilters,
  } = useLibraryFiltersStore();

  const { statusMap, ensureLoaded: ensureReadingList } = useReadingListStore();
  useEffect(() => { ensureReadingList(); }, [ensureReadingList]);
  usePageTitle(library?.name ?? null);
  // Стабильный ключ для фильтров — примитив вместо массивов в deps
  const filtersKey = JSON.stringify([selectedGenres, selectedAuthors, selectedSeries, selectedTags]);

  const showToast = (message: string, type: Toast['type'] = 'info') => {
    const id = ++toastCounter;
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4000);
  };

  // Загружаем библиотеки если ещё не в store
  useEffect(() => {
    if (loaded) return;
    fetchLibraries();
  }, [loaded, fetchLibraries]);

  // Редирект если библиотека не найдена (после загрузки store)
  useEffect(() => {
    if (loaded && !library) router.replace('/library');
  }, [loaded, library, router]);

  // Инициализация фильтров из URL (один раз при монтировании)
  // resetFilters вызывается первым, чтобы очистить остатки от предыдущей библиотеки
  // без инкремента filterVersion (иначе URL-синхронизация сработала бы на старом slug)
  useEffect(() => {
    resetFilters();
    const genres = searchParams.getAll('genres');
    const authors = searchParams.getAll('authors');
    const series = searchParams.getAll('series');
    const tags = searchParams.getAll('tags');

    if (genres.length > 0 || authors.length > 0 || series.length > 0 || tags.length > 0) {
      setAllFilters(genres, authors, series, tags);
    }
    setUrlInitDone(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Синхронизация состояния → URL (для шаринга и восстановления)
  useEffect(() => {
    if (!urlInitDone) return;
    const params = new URLSearchParams();
    if (debouncedQuery) params.set('q', debouncedQuery);
    if (page > 1) params.set('page', String(page));
    if (sortBy !== 'year') params.set('sort', sortBy);
    selectedGenres.forEach((g) => params.append('genres', g));
    selectedAuthors.forEach((a) => params.append('authors', a));
    selectedSeries.forEach((s) => params.append('series', s));
    selectedTags.forEach((t) => params.append('tags', t));

    const qs = params.toString();
    const newUrl = `/lib/${librarySlug}${qs ? '?' + qs : ''}`;
    const currentUrl = window.location.pathname + window.location.search;

    if (newUrl !== currentUrl) {
      router.replace(newUrl, { scroll: false });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlInitDone, debouncedQuery, page, sortBy, filtersKey, librarySlug]);

  // Загрузка метаданных фильтров (жанры + счётчики) — один раз при смене библиотеки
  const libraryId = library?.id ?? null;
  useEffect(() => {
    if (!libraryId) return;
    const controller = new AbortController();
    fetch(`/api/library/filters?libraryId=${libraryId}`, { signal: controller.signal })
      .then(r => r.json())
      .then(data => {
        if (!controller.signal.aborted) {
          setFiltersMeta(data.genres || [], data.genreGroups || [], data.authorCount || 0, data.seriesCount || 0, data.tagCount || 0);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [libraryId, reloadKey]);

  // Загрузка книг — при смене страницы, фильтров, сортировки, поиска
  // urlInitDone гарантирует, что фильтры из URL установлены до первого запроса
  useEffect(() => {
    if (!libraryId || !urlInitDone) return;
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;

    setLoading(true);
    const params = new URLSearchParams({
      q: debouncedQuery,
      page: String(page),
      limit: String(LIMIT),
      sortBy,
      libraryId: String(libraryId),
    });
    selectedGenres.forEach((g) => params.append('genres', g));
    selectedAuthors.forEach((a) => params.append('authors', a));
    selectedSeries.forEach((s) => params.append('series', s));
    selectedTags.forEach((t) => params.append('tags', t));

    fetch(`/api/books?${params}`, { signal: controller.signal })
      .then(r => { if (!r.ok) throw new Error(); return r.json(); })
      .then(data => {
        if (!controller.signal.aborted) {
          setBooks(data.books || []);
          setTotal(data.total || 0);
          setInitialLoaded(true);
          setLoading(false);
        }
      })
      .catch(e => {
        if ((e as Error).name === 'AbortError') return;
        if (!controller.signal.aborted) {
          showToast('Не удалось загрузить книги', 'error');
          setLoading(false);
        }
      });

    return () => controller.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [libraryId, urlInitDone, page, filterVersion, sortBy, debouncedQuery, filtersKey, reloadKey]);

  // Show skeleton only if loading takes longer than 1 second (after initial load)
  useEffect(() => {
    if (!loading) { setShowSkeleton(false); return; }
    if (!initialLoaded) { setShowSkeleton(true); return; } // first load — show immediately
    const timer = setTimeout(() => setShowSkeleton(true), 500);
    return () => clearTimeout(timer);
  }, [loading, initialLoaded]);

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
    console.log('[scroll-restore] effect fired', { loading, initialLoaded, alreadyRestored: scrollRestored.current });
    if (loading || !initialLoaded || scrollRestored.current) return;
    scrollRestored.current = true;
    const url = window.location.pathname + window.location.search;
    const intent = sessionStorage.getItem(`scroll_intent:${url}`);
    const saved = sessionStorage.getItem(`scroll:${url}`);
    console.log('[scroll-restore] url:', url, '| intent:', intent, '| saved:', saved);
    console.log('[scroll-restore] all sessionStorage keys:', Object.keys(sessionStorage));
    if (!intent) return;
    sessionStorage.removeItem(`scroll_intent:${url}`);
    const y = parseInt(saved ?? '0', 10);
    console.log('[scroll-restore] scrolling to y =', y);
    if (y > 0) {
      let attempts = 0;
      const tryScroll = () => {
        const docH = document.documentElement.scrollHeight;
        console.log(`[scroll-restore] attempt ${attempts + 1}, docH=${docH}, scrollY=${window.scrollY}, target=${y}`);
        window.scrollTo(0, y);
        console.log(`[scroll-restore] after scrollTo: scrollY=${window.scrollY}`);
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

  const handleUpload = async (file: File) => {
    if (!library) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('libraryId', String(library.id));
      const res = await fetch('/api/books/upload', { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed');
      showToast(`Книга "${data.book?.title || file.name}" добавлена`, 'success');
      reload();
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Ошибка загрузки', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = useCallback(async (bookId: number) => {
    if (!confirm('Удалить эту книгу?')) return;
    try {
      const res = await fetch(`/api/books/${bookId}`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      showToast('Книга удалена', 'success');
      reload();
    } catch {
      showToast('Не удалось удалить книгу', 'error');
    }
  }, [reload]);

  const handleBookClick = useCallback((_bookId: number) => {
    const url = window.location.pathname + window.location.search;
    console.log('[scroll-save] saving scrollY =', window.scrollY, 'for url =', url);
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
  const hasFilters = selectedGenres.length > 0 || selectedAuthors.length > 0 || selectedSeries.length > 0 || selectedTags.length > 0;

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
          { base: 'dateAdded', desc: 'dateAdded', asc: 'dateAdded_asc', label: 'Дата добавления' },
        ]}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        viewModeStorageKey="library_viewMode"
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
      {showSkeleton ? (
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
                  {books.map((book) => (
                    <BookCard key={book.id} book={book} viewMode="grid"
                      href={`/lib/${librarySlug}/book/${book.id}`}
                      onClick={handleBookClick}
                      onDelete={handleDelete}
                      bookmarkStatus={book.id ? statusMap.get(book.id) ?? null : null}
                    />
                  ))}
                </div>
              )}
              {viewMode === 'list' && (
                <div className="space-y-2">
                  {books.map((book) => (
                    <BookCard key={book.id} book={book} viewMode="list"
                      href={`/lib/${librarySlug}/book/${book.id}`}
                      onClick={handleBookClick}
                      onDelete={handleDelete}
                      bookmarkStatus={book.id ? statusMap.get(book.id) ?? null : null}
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
                      <button key={`dots-${idx}`} className="join-item btn btn-sm btn-disabled">…</button>
                    ) : (
                      <button key={p} className={`join-item btn btn-sm ${p === page ? 'btn-active' : ''}`} onClick={() => setPage(p)}>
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
    </div>
  );
}
