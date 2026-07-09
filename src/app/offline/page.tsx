'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { MdFilterList, MdMenuBook, MdOfflineBolt, MdRefresh } from 'react-icons/md';
import BookListControls from '@/components/BookListControls';
import ReaderClient from '@/components/reader/ReaderClient';
import TopBar from '@/components/TopBar';
import OfflineBookCard from '@/components/offline/OfflineBookCard';
import OfflineFilterPanel from '@/components/offline/OfflineFilterPanel';
import {
  buildOfflineFacets,
  filterOfflineItems,
  getDefaultOfflineFilters,
  hasActiveOfflineFilters,
  sortOfflineItems,
  type OfflineCatalogFilters,
  type OfflineCatalogItem,
  type OfflineViewMode,
} from '@/offline/offlineCatalog';
import {
  formatOfflineSize,
  getOfflineProgress,
  listOfflineBooks,
  removeBookOffline,
} from '@/offline/offlineBookStore';

const LIMIT = 100;
const VIEW_MODE_STORAGE_KEY = 'offline_viewMode';
const SORT_STORAGE_KEY = 'offline_sortBy';

function getInitialViewMode(): OfflineViewMode {
  if (typeof window === 'undefined') return 'grid';
  const value = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
  return value === 'list' ? 'list' : 'grid';
}

function getInitialSortBy(): string {
  if (typeof window === 'undefined') return 'saved';
  return localStorage.getItem(SORT_STORAGE_KEY) ?? 'saved';
}

function formatBookCount(value: number): string {
  const mod10 = value % 10;
  const mod100 = value % 100;
  if (mod10 === 1 && mod100 !== 11) return `${value} книга`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return `${value} книги`;
  return `${value} книг`;
}

export default function OfflinePage() {
  const [items, setItems] = useState<OfflineCatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [activeReaderBookId, setActiveReaderBookId] = useState<number | null>(null);
  const [storageEstimate, setStorageEstimate] = useState<{ usage?: number; quota?: number } | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState<OfflineCatalogFilters>(() => getDefaultOfflineFilters());
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState(getInitialSortBy);
  const [viewMode, setViewMode] = useState<OfflineViewMode>(getInitialViewMode);
  const [page, setPage] = useState(1);
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const records = await listOfflineBooks();
      const nextItems = await Promise.all(
        records.map(async (record) => ({
          record,
          book: record.book,
          progress: await getOfflineProgress(record.bookId).catch(() => null),
        })),
      );
      setItems(nextItems);
      if ('storage' in navigator && navigator.storage?.estimate) {
        setStorageEstimate(await navigator.storage.estimate());
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setActiveReaderBookId(null);
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    setPage(1);
  }, [filters, sortBy]);

  const totalSize = useMemo(
    () => items.reduce((sum, item) => sum + (item.record.sizeBytes ?? 0), 0),
    [items],
  );

  const facets = useMemo(() => buildOfflineFacets(items), [items]);
  const activeFilters = hasActiveOfflineFilters(filters);

  const visibleItems = useMemo(() => {
    const filtered = filterOfflineItems(items, filters);
    return sortOfflineItems(filtered, sortBy);
  }, [items, filters, sortBy]);

  const totalPages = Math.max(1, Math.ceil(visibleItems.length / LIMIT));
  const pageItems = useMemo(() => {
    const safePage = Math.min(page, totalPages);
    return visibleItems.slice((safePage - 1) * LIMIT, safePage * LIMIT);
  }, [page, totalPages, visibleItems]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    if (searchTimeout.current) clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(() => {
      setFilters((current) => ({ ...current, query: value }));
      setPage(1);
    }, 300);
  };

  const resetFilters = () => {
    if (searchTimeout.current) clearTimeout(searchTimeout.current);
    setSearchQuery('');
    setFilters(getDefaultOfflineFilters());
    setPage(1);
  };

  const handleRemove = async (bookId: number) => {
    if (!confirm('Удалить локальную копию книги?')) return;
    setRemovingId(bookId);
    try {
      await removeBookOffline(bookId);
      setItems((current) => current.filter((item) => item.record.bookId !== bookId));
    } finally {
      setRemovingId(null);
    }
  };

  const openOfflineReader = (bookId: number) => {
    window.history.pushState({ offlineReaderBookId: bookId }, '', `#reader-${bookId}`);
    setActiveReaderBookId(bookId);
  };

  if (activeReaderBookId !== null) {
    return (
      <div className="fixed inset-0 z-[100] bg-base-200">
        <ReaderClient
          bookId={activeReaderBookId}
          onBack={() => setActiveReaderBookId(null)}
        />
      </div>
    );
  }

  const storageText = storageEstimate?.usage && storageEstimate?.quota
    ? ` · хранилище ${formatOfflineSize(storageEstimate.usage)} из ${formatOfflineSize(storageEstimate.quota)}`
    : '';

  return (
    <div>
      <TopBar>
        <div className="flex items-center gap-2">
          <MdOfflineBolt size={24} className="text-primary" />
          <h1 className="text-2xl font-bold">Офлайн</h1>
        </div>
      </TopBar>

      <BookListControls
        className="mb-3"
        searchQuery={searchQuery}
        onSearchChange={handleSearchChange}
        searchPlaceholder="Поиск в сохранённых книгах..."
        sortBy={sortBy}
        onSortChange={setSortBy}
        sortStorageKey={SORT_STORAGE_KEY}
        sortGroups={[
          { base: 'saved', desc: 'saved', asc: 'saved_asc', label: 'Дата сохранения' },
          { base: 'title', desc: 'title_desc', asc: 'title', label: 'Название' },
          { base: 'author', desc: 'author_desc', asc: 'author', label: 'Автор' },
          { base: 'year', desc: 'year', asc: 'year_asc', label: 'Год выхода' },
          { base: 'size', desc: 'size', asc: 'size_asc', label: 'Размер' },
          { base: 'format', desc: 'format_desc', asc: 'format', label: 'Формат' },
          { base: 'progress', desc: 'progress', asc: 'progress_asc', label: 'Прогресс' },
        ]}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        viewModeStorageKey={VIEW_MODE_STORAGE_KEY}
        viewModeCookieKey=""
        leading={
          <>
            <button
              className={`btn btn-sm gap-2 ${filtersOpen || activeFilters ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setFiltersOpen((value) => !value)}
            >
              <MdFilterList size={18} />
              Фильтры
            </button>
            <button className="btn btn-ghost btn-sm gap-2" onClick={load} disabled={loading}>
              <MdRefresh size={18} />
              Обновить
            </button>
          </>
        }
      />

      {filtersOpen ? (
        <OfflineFilterPanel
          filters={filters}
          facets={facets}
          active={activeFilters}
          onChange={(nextFilters) => {
            setFilters(nextFilters);
            setSearchQuery(nextFilters.query);
            setPage(1);
          }}
          onReset={resetFilters}
        />
      ) : null}

      <p className="mb-3 text-sm text-base-content/60">
        {formatBookCount(visibleItems.length)}
        {visibleItems.length !== items.length ? ` из ${formatBookCount(items.length)}` : ''}
        {' '}· {formatOfflineSize(totalSize)}
        {storageText}
      </p>

      {loading ? (
        viewMode === 'grid' ? (
          <div className="grid grid-cols-3 gap-2 md:grid-cols-5 xl:grid-cols-7">
            {Array.from({ length: 10 }).map((_, index) => (
              <div key={index}>
                <div className="aspect-[2/3] animate-pulse rounded bg-base-300" />
                <div className="space-y-2 p-2.5">
                  <div className="h-4 w-full animate-pulse rounded bg-base-300" />
                  <div className="h-3 w-2/3 animate-pulse rounded bg-base-300" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-2">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="h-24 animate-pulse rounded bg-base-300" />
            ))}
          </div>
        )
      ) : visibleItems.length === 0 ? (
        <div className="rounded-lg bg-base-100 py-20 text-center">
          <div className="mb-4 text-6xl">📚</div>
          <h2 className="mb-2 text-2xl font-bold">
            {activeFilters ? 'Ничего не найдено' : 'Пока нет сохранённых книг'}
          </h2>
          <p className="mx-auto mb-4 max-w-lg text-base-content/70">
            {activeFilters
              ? 'Попробуйте изменить параметры поиска или фильтры.'
              : 'Добавьте книгу в закладки или список чтения, и приложение сохранит её для чтения без сети.'}
          </p>
          {activeFilters ? (
            <button className="btn btn-primary" onClick={resetFilters}>Сбросить фильтры</button>
          ) : (
            <a className="btn btn-primary" href="/library">
              <MdMenuBook size={18} />
              Перейти в библиотеку
            </a>
          )}
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-3 gap-2 md:grid-cols-5 xl:grid-cols-7">
          {pageItems.map((item) => (
            <OfflineBookCard
              key={item.record.bookId}
              item={item}
              viewMode="grid"
              removing={removingId === item.record.bookId}
              onOpen={openOfflineReader}
              onRemove={handleRemove}
            />
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {pageItems.map((item) => (
            <OfflineBookCard
              key={item.record.bookId}
              item={item}
              viewMode="list"
              removing={removingId === item.record.bookId}
              onOpen={openOfflineReader}
              onRemove={handleRemove}
            />
          ))}
        </div>
      )}

      {totalPages > 1 ? (
        <div className="mt-8 flex justify-center">
          <div className="join">
            <button className="btn join-item btn-sm" disabled={page === 1} onClick={() => setPage(1)}>«</button>
            <button className="btn join-item btn-sm" disabled={page === 1} onClick={() => setPage((current) => current - 1)}>‹</button>
            {Array.from({ length: Math.min(totalPages, 7) }, (_, index) => {
              const pageNumber = index + 1;
              return (
                <button
                  key={pageNumber}
                  className={`btn join-item btn-sm ${pageNumber === page ? 'btn-active' : ''}`}
                  onClick={() => setPage(pageNumber)}
                >
                  {pageNumber}
                </button>
              );
            })}
            <button className="btn join-item btn-sm" disabled={page >= totalPages} onClick={() => setPage((current) => current + 1)}>›</button>
            <button className="btn join-item btn-sm" disabled={page >= totalPages} onClick={() => setPage(totalPages)}>»</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
