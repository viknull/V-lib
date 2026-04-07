'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { usePageTitle } from '@/hooks/usePageTitle';
import { Book, ReadingListStatus, READING_LIST_STATUS_LABELS } from '@/types';
import BookCard from '@/components/BookCard';
import BookmarkButton from '@/components/BookmarkButton';
import { useReadingListStore } from '@/store/readingListStore';
import TopBar from '@/components/TopBar';
import { MdBookmarks, MdMenuBook, MdSchedule, MdCheckCircle, MdClose, MdList } from 'react-icons/md';
import BookListControls from '@/components/BookListControls';

interface BookmarkBook extends Book {
  readingListStatus: ReadingListStatus;
  readingListUpdatedAt: number;
  readingProgress: {
    fraction: number;
    sectionIndex?: number;
    lastReadAt?: string;
    isCompleted: boolean;
  } | null;
}

const STATUS_TABS: { key: ReadingListStatus | 'all'; label: string; icon: React.ReactNode }[] = [
  { key: 'all', label: 'Все', icon: <MdList size={16} /> },
  { key: 'reading', label: READING_LIST_STATUS_LABELS.reading, icon: <MdMenuBook size={16} /> },
  { key: 'want_to_read', label: READING_LIST_STATUS_LABELS.want_to_read, icon: <MdSchedule size={16} /> },
  { key: 'read', label: READING_LIST_STATUS_LABELS.read, icon: <MdCheckCircle size={16} /> },
  { key: 'not_interested', label: READING_LIST_STATUS_LABELS.not_interested, icon: <MdClose size={16} /> },
];

const STATUS_COLORS: Record<ReadingListStatus, string> = {
  reading: 'text-success',
  want_to_read: 'text-info',
  read: 'text-primary',
  not_interested: 'text-base-content/40',
};

export default function BookmarksPage() {
  const router = useRouter();
  const { statusMap, setStatus, removeStatus } = useReadingListStore();
  usePageTitle('Закладки');

  const [books, setBooks] = useState<BookmarkBook[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [activeStatus, setActiveStatus] = useState<ReadingListStatus | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [sortBy, setSortBy] = useState(() =>
    typeof window !== 'undefined' ? (localStorage.getItem('bookmarks_sortBy') ?? 'updated') : 'updated'
  );
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() =>
    typeof window !== 'undefined' ? ((localStorage.getItem('bookmarks_viewMode') as 'grid' | 'list') ?? 'grid') : 'grid'
  );
  const [page, setPage] = useState(1);
  const LIMIT = 100;

  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const loadBooks = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);

    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(LIMIT),
        sortBy,
        q: debouncedQuery,
      });
      if (activeStatus !== 'all') params.set('status', activeStatus);

      const res = await fetch(`/api/reading-list?${params}`, { signal: controller.signal });
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (!controller.signal.aborted) {
        setBooks(data.books ?? []);
        setTotal(data.total ?? 0);
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [page, sortBy, debouncedQuery, activeStatus]);

  useEffect(() => { loadBooks(); }, [loadBooks]);

  // Reload when statusMap changes (user toggled bookmark elsewhere)
  useEffect(() => { loadBooks(); }, [statusMap]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    if (searchTimeout.current) clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(() => {
      setDebouncedQuery(value);
      setPage(1);
    }, 400);
  };

  const handleStatusTab = (s: ReadingListStatus | 'all') => {
    setActiveStatus(s);
    setPage(1);
  };

  const handleBookClick = useCallback((bookId: number) => {
    const book = books.find((b) => b.id === bookId);
    router.push(`/library/book/${bookId}`);
  }, [books, router]);

  // Не удаляем книгу из БД, просто убираем из закладок
  const handleDelete = useCallback(async (bookId: number) => {
    if (!confirm('Удалить книгу из закладок?')) return;
    await removeStatus(bookId);
    setBooks((prev) => prev.filter((b) => b.id !== bookId));
    setTotal((t) => t - 1);
  }, [removeStatus]);

  const totalPages = Math.ceil(total / LIMIT);

  const statusCounts = books.reduce<Record<string, number>>((acc, b) => {
    acc[b.readingListStatus] = (acc[b.readingListStatus] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div>
      <TopBar>
        <div className="flex items-center gap-2">
          <MdBookmarks size={24} className="text-primary" />
          <h1 className="text-2xl font-bold">Закладки</h1>
        </div>
      </TopBar>

      {/* Табы статуса */}
      <div className="flex flex-wrap gap-1 mb-4 border-b border-base-200 pb-3">
        {STATUS_TABS.map(({ key, label, icon }) => (
          <button
            key={key}
            className={`btn btn-sm gap-1.5 ${
              activeStatus === key
                ? 'btn-primary'
                : 'btn-ghost'
            }`}
            onClick={() => handleStatusTab(key)}
          >
            {icon}
            {label}
            {key !== 'all' && (
              <span className="badge badge-sm ml-0.5">
                {key === activeStatus ? total : (statusCounts[key] ?? '')}
              </span>
            )}
            {key === 'all' && activeStatus === 'all' && (
              <span className="badge badge-sm ml-0.5">{total}</span>
            )}
          </button>
        ))}
      </div>

      {/* Панель действий */}
      <BookListControls
        className="mb-3"
        searchQuery={searchQuery}
        onSearchChange={handleSearchChange}
        sortBy={sortBy}
        onSortChange={setSortBy}
        sortStorageKey="bookmarks_sortBy"
        sortGroups={[
          { base: 'year',    desc: 'year',        asc: 'year_asc',    label: 'Год выхода' },
          { base: 'title',   desc: 'title_desc',  asc: 'title',       label: 'Название' },
          { base: 'updated', desc: 'updated',     asc: 'updated_asc', label: 'Дата изменения' },
          { base: 'added',   desc: 'added',       asc: 'added_asc',   label: 'Дата добавления' },
        ]}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        viewModeStorageKey="bookmarks_viewMode"
      />

      <p className="text-sm text-base-content/60 mb-3">
        {total} {total === 1 ? 'книга' : total < 5 ? 'книги' : 'книг'}
      </p>

      {/* Список книг */}
      {loading ? (
        viewMode === 'grid' ? (
          <div className="grid grid-cols-3 md:grid-cols-5 xl:grid-cols-7 gap-2">
            {Array.from({ length: 10 }).map((_, i) => (
              <div key={i}>
                <div className="aspect-[2/3] bg-base-300 rounded animate-pulse" />
                <div className="p-2.5 space-y-2">
                  <div className="h-4 bg-base-300 rounded w-full animate-pulse" />
                  <div className="h-3 bg-base-300 rounded w-2/3 animate-pulse" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex gap-4 p-3 bg-base-300 rounded h-24 animate-pulse" />
            ))}
          </div>
        )
      ) : books.length === 0 ? (
        <div className="text-center py-20 bg-base-100 rounded-lg">
          <div className="text-6xl mb-4">🔖</div>
          <h2 className="text-2xl font-bold mb-2">
            {searchQuery || activeStatus !== 'all' ? 'Ничего не найдено' : 'Нет закладок'}
          </h2>
          <p className="text-base-content/70 mb-4">
            {searchQuery || activeStatus !== 'all'
              ? 'Попробуйте изменить параметры поиска'
              : 'Добавляйте книги в закладки, нажав на иконку закладки'}
          </p>
          {!searchQuery && activeStatus === 'all' && (
            <button className="btn btn-primary" onClick={() => router.push('/library')}>
              <MdMenuBook size={18} />
              Перейти в библиотеку
            </button>
          )}
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-3 md:grid-cols-5 xl:grid-cols-7 gap-2">
          {books.map((book) => (
            <BookCard
              key={book.id}
              book={book}
              viewMode="grid"
              href={`/library/book/${book.id}`}
              onClick={handleBookClick}
              onDelete={handleDelete}
              bookmarkStatus={book.readingListStatus}
              showProgress={
                book.readingProgress && !book.readingProgress.isCompleted
                  ? Math.round((book.readingProgress.fraction ?? 0) * 100)
                  : undefined
              }
            />
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {books.map((book) => (
            <div key={book.id} className="card bg-base-100 shadow-sm hover:shadow-md border border-base-200 transition-all">
              <div className="card-body p-4 flex-row gap-4">
                {/* Обложка с прогрессом */}
                <div
                  className="relative w-28 h-40 flex-shrink-0 rounded overflow-hidden cursor-pointer"
                  onClick={() => handleBookClick(book.id!)}
                >
                  <div className="w-full h-full">
                    <img
                      src={`/api/covers/${book.id}`}
                      alt={book.title}
                      className="absolute inset-0 w-full h-full object-cover"
                      onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                    />
                  </div>
                  {/* Прогресс */}
                  {book.readingProgress && !book.readingProgress.isCompleted && (
                    <div className="absolute bottom-0 left-0 right-0 h-1.5 bg-black/30">
                      <div
                        className="h-full bg-success"
                        style={{ width: `${Math.round((book.readingProgress.fraction ?? 0) * 100)}%` }}
                      />
                    </div>
                  )}
                  {book.readingProgress?.isCompleted && (
                    <div className="absolute bottom-0 left-0 right-0 h-1.5 bg-primary/80" />
                  )}
                </div>

                {/* Информация */}
                <div className="flex-1 min-w-0 cursor-pointer" onClick={() => handleBookClick(book.id!)}>
                  {book.series && (
                    <p className="text-xs text-primary mb-0.5 truncate">{book.series}</p>
                  )}
                  <h3 className="font-bold text-base leading-snug line-clamp-2 hover:text-primary transition-colors mb-0.5">
                    {book.title}
                  </h3>
                  {(book.authors?.length || book.author) && (
                    <p className="text-sm text-base-content/60 mb-2">
                      {book.authors && book.authors.length > 1 ? book.authors.join(', ') : book.author}
                    </p>
                  )}

                  {/* Статус + прогресс */}
                  <div className="flex flex-wrap items-center gap-3 mb-2">
                    <span className={`flex items-center gap-1 text-xs font-medium ${STATUS_COLORS[book.readingListStatus]}`}>
                      {book.readingListStatus === 'reading' && <MdMenuBook size={13} />}
                      {book.readingListStatus === 'want_to_read' && <MdSchedule size={13} />}
                      {book.readingListStatus === 'read' && <MdCheckCircle size={13} />}
                      {book.readingListStatus === 'not_interested' && <MdClose size={13} />}
                      {READING_LIST_STATUS_LABELS[book.readingListStatus]}
                    </span>

                    {book.readingProgress && (
                      <span className="text-xs text-base-content/50">
                        {book.readingProgress.isCompleted
                          ? 'Дочитано'
                          : `${Math.round((book.readingProgress.fraction ?? 0) * 100)}% прочитано`}
                      </span>
                    )}
                  </div>

                  {book.genres && book.genres.length > 0 && (
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 mb-1">
                      {book.genres.slice(0, 3).map((genre) => (
                        <span key={genre} className="text-xs text-primary">{genre}</span>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-x-3 text-xs text-base-content/50">
                    {book.year != null && <span>{book.year}</span>}
                    {book.pages != null && <span>{book.pages} стр.</span>}
                    {book.language && <span className="uppercase">{book.language}</span>}
                  </div>
                </div>

                {/* Кнопки справа */}
                <div className="flex-shrink-0 flex flex-col gap-1 items-center">
                  <BookmarkButton bookId={book.id!} size="sm" />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Пагинация */}
      {totalPages > 1 && (
        <div className="flex justify-center mt-8">
          <div className="join">
            <button className="join-item btn btn-sm" disabled={page === 1} onClick={() => setPage(1)}>«</button>
            <button className="join-item btn btn-sm" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>‹</button>
            {Array.from({ length: Math.min(totalPages, 7) }, (_, i) => i + 1).map((p) => (
              <button key={p} className={`join-item btn btn-sm ${p === page ? 'btn-active' : ''}`} onClick={() => setPage(p)}>
                {p}
              </button>
            ))}
            <button className="join-item btn btn-sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>›</button>
            <button className="join-item btn btn-sm" disabled={page >= totalPages} onClick={() => setPage(totalPages)}>»</button>
          </div>
        </div>
      )}
    </div>
  );
}
