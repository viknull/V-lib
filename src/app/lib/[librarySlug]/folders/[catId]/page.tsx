'use client';

import { useEffect, useState, useRef, use } from 'react';
import { useRouter } from 'next/navigation';
import { Library, FolderItem, Category } from '@/types/library';
import { Book } from '@/types';
import FolderCard from '@/components/FolderCard';
import BookCard from '@/components/BookCard';
import { MdArrowBack, MdGridView, MdViewList, MdSort, MdSearch } from 'react-icons/md';
import { useLibrariesStore } from '@/store/librariesStore';
import TopBar from '@/components/TopBar';

type SortBy = 'title' | 'author' | 'newest' | 'oldest' | 'dateAdded';

const SORT_LABELS: Record<SortBy, string> = {
  title:     'По названию',
  author:    'По автору',
  newest:    'Сначала новые',
  oldest:    'Сначала старые',
  dateAdded: 'По дате добавления',
};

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
  const [allCats, setAllCats]       = useState<Category[]>([]);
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
      ? (localStorage.getItem('library_viewMode') as 'grid' | 'list') ?? 'grid'
      : 'grid'
  );

  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const libIdRef = useRef<number | null>(null);

  // ── Разовая загрузка: библиотека + категории ────────────────────────────
  useEffect(() => {
    setLibLoading(true);
    fetchLibraries().then(async (libs) => {
      const found = libs.find((l) => l.slug === librarySlug);
      if (!found) { router.replace('/library'); setLibLoading(false); return; }
      setLibrary(found);
      libIdRef.current = found.id;

      if (!isUncategorized) {
        try {
          const catsRes = await fetch(`/api/categories?libraryId=${found.id}&tree=false`);
          const catsData = await catsRes.json();
          const cats: Category[] = catsData.categories || [];
          setAllCats(cats);

          const numCatId = Number(catId);
          const cur = cats.find((c) => c.id === numCatId) ?? null;
          setCategory(cur);

          const crumbs: Category[] = [];
          let node = cur;
          while (node) {
            crumbs.unshift(node);
            node = node.parentId ? cats.find((c) => c.id === node!.parentId) ?? null : null;
          }
          setBreadcrumbs(crumbs);
        } catch {}
      }
      setLibLoading(false);
    });
  }, [librarySlug, catId, fetchLibraries]);

  // ── Загрузка книг (при изменении q / sortBy / page) ─────────────────────
  useEffect(() => {
    if (libLoading || !libIdRef.current) return;
    loadBooks(searchQuery, page);
  }, [libLoading, page, sortBy]);

  const loadBooks = (q: string, p: number) => {
    const libId = libIdRef.current;
    if (!libId) return;
    setBooksLoading(true);

    let url: string;
    if (isUncategorized) {
      url = `/api/books?libraryId=${libId}&uncategorized=true&page=${p}&limit=${LIMIT}&q=${encodeURIComponent(q)}&sortBy=${sortBy}`;
    } else {
      url = `/api/folders?libraryId=${libId}&categoryId=${catId}&page=${p}&limit=${LIMIT}&q=${encodeURIComponent(q)}&sortBy=${sortBy}`;
    }

    fetch(url)
      .then((r) => r.json())
      .then((d) => {
        if (isUncategorized) {
          setBooks(d.books || []);
          setBooksTotal(d.total || 0);
          setFolders([]);
        } else {
          setFolders(d.folders || []);
          setBooks(d.books || []);
          setBooksTotal(d.booksTotal || 0);
        }
      })
      .catch(() => {})
      .finally(() => setBooksLoading(false));
  };

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    setPage(1);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => loadBooks(value, 1), 350);
  };

  const handleSortChange = (s: SortBy) => {
    setSortBy(s);
    localStorage.setItem('folder_sortBy', s);
    setPage(1);
    // useEffect с sortBy сам вызовет loadBooks
  };

  const totalPages = Math.ceil(booksTotal / LIMIT);
  const hasBooks = books.length > 0 || booksLoading;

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
      <div className="flex flex-wrap items-center gap-2 mb-6">
        {/* Назад */}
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

        {/* Поиск */}
        <label className="input input-bordered input-sm flex items-center gap-2 flex-1 min-w-[180px]">
          <MdSearch size={16} className="text-base-content/40 shrink-0" />
          <input
            type="search"
            placeholder="Поиск по названию или автору..."
            className="grow bg-transparent outline-none"
            value={searchQuery}
            onChange={(e) => handleSearchChange(e.target.value)}
          />
        </label>

        {/* Сортировка */}
        <div className="dropdown dropdown-end">
          <div tabIndex={0} className="btn btn-sm btn-ghost gap-1">
            <MdSort size={16} />
            {SORT_LABELS[sortBy]}
          </div>
          <ul tabIndex={0} className="dropdown-content z-[50] menu p-2 shadow bg-base-100 rounded-box w-52">
            {(Object.keys(SORT_LABELS) as SortBy[]).map((s) => (
              <li key={s}>
                <a
                  className={sortBy === s ? 'active' : ''}
                  onClick={() => handleSortChange(s)}
                >
                  {SORT_LABELS[s]}
                </a>
              </li>
            ))}
          </ul>
        </div>

        {/* Вид */}
        <div className="flex items-center gap-1">
          <button
            className={`btn btn-sm ${viewMode === 'grid' ? 'btn-active' : 'btn-ghost'}`}
            onClick={() => { setViewMode('grid'); localStorage.setItem('library_viewMode', 'grid'); }}
          >
            <MdGridView size={18} />
          </button>
          <button
            className={`btn btn-sm ${viewMode === 'list' ? 'btn-active' : 'btn-ghost'}`}
            onClick={() => { setViewMode('list'); localStorage.setItem('library_viewMode', 'list'); }}
          >
            <MdViewList size={18} />
          </button>
        </div>
      </div>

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
