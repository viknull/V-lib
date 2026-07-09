'use client';

import { useCallback, useEffect, useState, useRef, use } from 'react';
import { useRouter } from 'next/navigation';
import { Library, FolderItem, Category } from '@/types/library';
import { Book } from '@/types';
import FolderCard from '@/components/FolderCard';
import BookCard from '@/components/BookCard';
import { MdArrowBack } from 'react-icons/md';
import { useLibrariesStore } from '@/store/librariesStore';
import TopBar from '@/components/TopBar';
import BookListControls from '@/components/BookListControls';
import { LIBRARY_VIEW_MODE_STORAGE_KEY } from '../../useLibraryViewMode';
import {
  buildBreadcrumbs,
  fetchFlatCategories,
  fetchFolderBrowse,
  fetchUncategorizedBooks,
} from '../foldersApi';

type SortBy = 'title' | 'title_desc' | 'author' | 'author_desc' | 'newest' | 'oldest' | 'dateAdded' | 'dateAdded_asc';

const LIMIT = 48;

export default function FolderPage({
  params,
}: {
  params: Promise<{ librarySlug: string; catId: string }>;
}) {
  const { librarySlug, catId } = use(params);
  const router = useRouter();
  const { fetchLibraries } = useLibrariesStore();
  const isUncategorized = catId === '__uncategorized__';

  const [library, setLibrary]       = useState<Library | null>(null);
  const [category, setCategory]     = useState<Category | null>(null);
  const [breadcrumbs, setBreadcrumbs] = useState<Category[]>([]);
  const [folders, setFolders]       = useState<FolderItem[]>([]);
  const [books, setBooks]           = useState<Book[]>([]);
  const [booksTotal, setBooksTotal] = useState(0);
  const [page, setPage]             = useState(1);
  const [libLoading, setLibLoading] = useState(true);
  const [booksLoading, setBooksLoading] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortBy>(() =>
    typeof window !== 'undefined'
      ? (localStorage.getItem('folder_sortBy') as SortBy) ?? 'title'
      : 'title'
  );
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() =>
    typeof window !== 'undefined'
      ? (localStorage.getItem(LIBRARY_VIEW_MODE_STORAGE_KEY) as 'grid' | 'list') ?? 'grid'
      : 'grid'
  );
  const [debouncedQuery, setDebouncedQuery] = useState('');

  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const libIdRef = useRef<number | null>(null);
  const booksRequestRef = useRef(0);

  // ── Разовая загрузка: библиотека + категории ────────────────────────────
  useEffect(() => {
    let cancelled = false;

    async function loadLibraryContext() {
      setLibLoading(true);
      try {
        const libs = await fetchLibraries();
        if (cancelled) return;

        const found = libs.find((l) => l.slug === librarySlug);
        if (!found) {
          router.replace('/library');
          return;
        }

        setLibrary(found);
        libIdRef.current = found.id;

        if (isUncategorized) {
          setCategory(null);
          setBreadcrumbs([]);
          return;
        }

        const cats = await fetchFlatCategories(found.id);
        if (cancelled) return;

        const numCatId = Number(catId);
        const currentCategory = cats.find((c) => c.id === numCatId) ?? null;
        setCategory(currentCategory);
        setBreadcrumbs(buildBreadcrumbs(currentCategory, cats));
      } catch {
        if (!cancelled) {
          setCategory(null);
          setBreadcrumbs([]);
        }
      } finally {
        if (!cancelled) {
          setLibLoading(false);
        }
      }
    }

    void loadLibraryContext();

    return () => {
      cancelled = true;
    };
  }, [catId, fetchLibraries, isUncategorized, librarySlug, router]);

  const loadBooks = useCallback((q: string, p: number) => {
    const libId = libIdRef.current;
    if (!libId) return;
    const libraryId = libId;

    const requestId = booksRequestRef.current + 1;
    booksRequestRef.current = requestId;
    setBooksLoading(true);

    async function load() {
      try {
        if (isUncategorized) {
          const data = await fetchUncategorizedBooks({ libraryId, page: p, limit: LIMIT, q, sortBy });
          if (booksRequestRef.current !== requestId) return;
          setBooks(data.books);
          setBooksTotal(data.total);
          setFolders([]);
          return;
        }

        const data = await fetchFolderBrowse({ libraryId, categoryId: catId, page: p, limit: LIMIT, q, sortBy });
        if (booksRequestRef.current !== requestId) return;
        setFolders(data.folders);
        setBooks(data.books);
        setBooksTotal(data.booksTotal);
      } catch {
        // Keep the current list visible if a refresh request fails.
      } finally {
        if (booksRequestRef.current === requestId) {
          setBooksLoading(false);
        }
      }
    }

    void load();
  }, [catId, isUncategorized, sortBy]);

  // ── Загрузка книг (при изменении q / sortBy / page) ─────────────────────
  useEffect(() => {
    if (libLoading || !libIdRef.current) return;
    loadBooks(debouncedQuery, page);
  }, [debouncedQuery, libLoading, loadBooks, page]);

  useEffect(() => () => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
  }, []);

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      setPage(1);
      setDebouncedQuery(value);
    }, 350);
  };

  const handleSortChange = (s: string) => {
    setSortBy(s as SortBy);
    setPage(1);
    // useEffect с sortBy сам вызовет loadBooks
  };

  const totalPages = Math.ceil(booksTotal / LIMIT);

  if (libLoading) {
    return (
      <div>
        <div className="flex items-center gap-1 mb-4">
          <div className="h-5 w-20 bg-base-300 rounded" />
          <div className="h-5 w-4 bg-base-300 rounded" />
          <div className="h-5 w-32 bg-base-300 rounded" />
        </div>
        <div className="h-9 w-56 bg-base-300 rounded mb-4" />
        <div className="grid grid-cols-3 md:grid-cols-5 xl:grid-cols-7 gap-2">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="aspect-[2/3] bg-base-300 rounded" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div>
      {/* ── Хлебные крошки ─────────────────────────────── */}
      <TopBar>
        <div className="flex items-center gap-1 text-sm flex-wrap">
          <button
            onClick={() => router.push(`/lib/${librarySlug}`)}
            className="text-base-content/60 hover:text-base-content"
          >
            {library?.icon} {library?.name}
          </button>
          <span className="text-base-content/30">/</span>
          <button
            onClick={() => router.push(`/lib/${librarySlug}/folders`)}
            className="text-base-content/60 hover:text-base-content"
          >
            Папки
          </button>
          {breadcrumbs.map((crumb, i) => (
            <span key={crumb.id} className="flex items-center gap-1">
              <span className="text-base-content/30">/</span>
              {i < breadcrumbs.length - 1 ? (
                <button
                  onClick={() => router.push(`/lib/${librarySlug}/folders/${crumb.id}`)}
                  className="text-base-content/60 hover:text-base-content"
                >
                  {crumb.name}
                </button>
              ) : (
                <span className="font-medium">{crumb.name}</span>
              )}
            </span>
          ))}
          {isUncategorized && (
            <>
              <span className="text-base-content/30">/</span>
              <span className="font-medium">Без категории</span>
            </>
          )}
        </div>
      </TopBar>

      {/* ── Панель инструментов ────────────────────────── */}
      <BookListControls
        className="mb-6"
        searchQuery={searchQuery}
        onSearchChange={handleSearchChange}
        sortBy={sortBy}
        onSortChange={handleSortChange}
        sortStorageKey="folder_sortBy"
        sortGroups={[
          { base: 'year',      desc: 'newest',      asc: 'oldest',        label: 'Год выхода' },
          { base: 'title',     desc: 'title_desc',  asc: 'title',         label: 'Название' },
          { base: 'author',    desc: 'author_desc', asc: 'author',        label: 'Автор' },
          { base: 'dateAdded', desc: 'dateAdded',   asc: 'dateAdded_asc', label: 'Дата добавления' },
        ]}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        viewModeStorageKey={LIBRARY_VIEW_MODE_STORAGE_KEY}
        leading={
          <button
            onClick={() => {
              if (category?.parentId) {
                router.push(`/lib/${librarySlug}/folders/${category.parentId}`);
              } else {
                router.push(`/lib/${librarySlug}/folders`);
              }
            }}
            className="btn btn-ghost btn-sm gap-1"
          >
            <MdArrowBack size={16} />
            Назад
          </button>
        }
      />

      {/* ── Дочерние папки (скрываем при поиске) ────────── */}
      {folders.length > 0 && !searchQuery && (
        <div className="mb-8">
          <h2 className="text-sm font-semibold mb-3 text-base-content/50 uppercase tracking-wide">
            Папки
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
            {folders.map((folder) => (
              <FolderCard
                key={folder.id ?? '__uncategorized__'}
                folder={folder}
                onClick={() => router.push(`/lib/${librarySlug}/folders/${folder.id}`)}
              />
            ))}
          </div>
        </div>
      )}

      {/* ── Книги ─────────────────────────────────────── */}
      <div>
        <div className="flex items-baseline gap-2 mb-3">
          <h2 className="text-sm font-semibold text-base-content/50 uppercase tracking-wide">
            Книги
          </h2>
          {!booksLoading && (
            <span className="text-sm text-base-content/40">
              {booksTotal > 0
                ? searchQuery
                  ? `${booksTotal} найдено`
                  : booksTotal
                : ''}
            </span>
          )}
        </div>

        {booksLoading ? (
          viewMode === 'grid' ? (
            <div className="grid grid-cols-3 md:grid-cols-5 xl:grid-cols-7 gap-2">
              {Array.from({ length: 10 }).map((_, i) => (
                <div key={i}>
                  <div className="aspect-[2/3] bg-base-300 rounded" />
                  <div className="p-2 space-y-1.5">
                    <div className="h-3.5 bg-base-300 rounded w-full" />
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
          <div className="text-center py-16 bg-base-100 rounded-lg">
            <div className="text-5xl mb-3">{searchQuery ? '🔍' : '📂'}</div>
            <p className="font-semibold">
              {searchQuery ? 'Ничего не найдено' : 'Нет книг в этой папке'}
            </p>
            {searchQuery && (
              <p className="text-sm text-base-content/50 mt-1">
                Попробуйте изменить запрос
              </p>
            )}
          </div>
        ) : (
          <>
            {viewMode === 'grid' && (
              <div className="grid grid-cols-3 md:grid-cols-5 xl:grid-cols-7 gap-2">
                {books.map((book) => (
                  <BookCard
                    key={book.id}
                    book={book}
                    viewMode="grid"
                    href={`/lib/${librarySlug}/book/${book.id}`}
                    onClick={() => router.push(`/lib/${librarySlug}/book/${book.id}`)}
                    onDelete={() => {}}
                  />
                ))}
              </div>
            )}
            {viewMode === 'list' && (
              <div className="space-y-2">
                {books.map((book) => (
                  <BookCard
                    key={book.id}
                    book={book}
                    viewMode="list"
                    href={`/lib/${librarySlug}/book/${book.id}`}
                    onClick={() => router.push(`/lib/${librarySlug}/book/${book.id}`)}
                    onDelete={() => {}}
                  />
                ))}
              </div>
            )}

            {totalPages > 1 && (
              <div className="flex justify-center gap-2 mt-8">
                <button className="btn btn-sm" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>←</button>
                <span className="btn btn-sm btn-ghost pointer-events-none">{page} / {totalPages}</span>
                <button className="btn btn-sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>→</button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
