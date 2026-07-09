'use client';

import { useEffect, useState, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Book, BookSection } from '@/types';
import {
  MdArrowBack,
  MdMenuBook,
  MdStar,
  MdDelete,
  MdDownload,
  MdEdit,
  MdZoomIn,
  MdZoomOut,
  MdFileDownload,
  MdChevronLeft,
  MdChevronRight,
} from 'react-icons/md';
import EditBookModal from '@/components/EditBookModal';
import BookCoverPlaceholder from '@/components/BookCoverPlaceholder';
import MaterialsManager from '@/components/MaterialsManager';
import BookmarkButton from '@/components/BookmarkButton';
import { useLibrariesStore } from '@/store/librariesStore';
import { useReadingListStore } from '@/store/readingListStore';
import TopBar from '@/components/TopBar';
import RawImage from '@/components/RawImage';
import { usePageTitle } from '@/hooks/usePageTitle';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { deleteBook, fetchBookDetailBootstrap, updateBook } from './bookDetailApi';

const FORMAT_BADGE: Record<string, string> = {
  EPUB: 'badge-primary',
  FB2: 'badge-secondary',
  FBZ: 'badge-secondary',
  PDF: 'badge-error',
  MOBI: 'badge-warning',
  AZW: 'badge-warning',
  AZW3: 'badge-warning',
  CBZ: 'badge-accent',
  TXT: 'badge-ghost',
  MD: 'badge-ghost',
};

type Tab = 'annotation' | 'contents' | 'materials' | 'statistics';

export default function BookDetailPage() {
  const params = useParams();
  const router = useRouter();
  const [book, setBook] = useState<Book | null>(null);
  const [sections, setSections] = useState<BookSection[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<Tab>('annotation');
  const { isAdmin } = useCurrentUser();
  const [readingProgress, setReadingProgress] = useState<{ fraction: number; isCompleted: boolean } | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [coverOpen, setCoverOpen] = useState(false);
  const [coverZoom, setCoverZoom] = useState(1);
  const [coverVariants, setCoverVariants] = useState<{ url: string; label: string }[]>([]);
  const [coverIndex, setCoverIndex] = useState(0);

  const bookId = params.id as string;
  const librarySlug = params.librarySlug as string | undefined;
  const { libraries, fetchLibraries } = useLibrariesStore();
  const { refreshBook } = useReadingListStore();
  usePageTitle(book?.title ?? null);

  // Ensure libraries are loaded (for slug lookup when no librarySlug in URL)
  useEffect(() => { if (!librarySlug) fetchLibraries(); }, [librarySlug, fetchLibraries]);

  const getLibrarySlug = () => {
    if (librarySlug) return librarySlug;
    const lib = book?.libraryId ? libraries.find(l => l.id === book.libraryId) : null;
    return lib?.slug ?? null;
  };

  const getFilterUrl = (type: 'author' | 'genre' | 'tag' | 'series', value: string) => {
    const slug = getLibrarySlug();
    if (!slug) return '/library';
    const paramName = type === 'author' ? 'authors' : type === 'genre' ? 'genres' : type === 'tag' ? 'tags' : 'series';
    return `/lib/${slug}?${paramName}=${encodeURIComponent(value)}`;
  };

  const filterBy = (type: 'author' | 'genre' | 'tag' | 'series', value: string, e: React.MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) return; // let browser handle
    e.preventDefault();
    router.push(getFilterUrl(type, value));
  };

  const loadBookDetails = useCallback(async () => {
    if (!bookId) return;
    setLoading(true);
    try {
      const data = await fetchBookDetailBootstrap(Number(bookId));
      setBook(data.book);
      setSections(data.sections);
      setCoverVariants(data.coverVariants);
      setReadingProgress(data.readingProgress);
    } catch {
      setBook(null);
    } finally {
      setLoading(false);
    }
  }, [bookId]);

  useEffect(() => {
    void loadBookDetails();
    // Свежо синхронизируем статус закладки — мог измениться на сервере (напр. авто-добавление при чтении)
    if (bookId) void refreshBook(parseInt(bookId, 10));
  }, [bookId, loadBookDetails, refreshBook]);

  const openLightbox = useCallback(() => {
    setCoverIndex(0);
    setCoverZoom(1);
    setCoverOpen(true);
  }, []);

  const closeLightbox = useCallback(() => {
    setCoverOpen(false);
    setCoverZoom(1);
  }, []);

  const prevCover = useCallback(() => {
    setCoverIndex((i) => (i - 1 + coverVariants.length) % coverVariants.length);
    setCoverZoom(1);
  }, [coverVariants.length]);

  const nextCover = useCallback(() => {
    setCoverIndex((i) => (i + 1) % coverVariants.length);
    setCoverZoom(1);
  }, [coverVariants.length]);

  useEffect(() => {
    if (!coverOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeLightbox();
      if (e.key === 'ArrowLeft') prevCover();
      if (e.key === 'ArrowRight') nextCover();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [coverOpen, closeLightbox, prevCover, nextCover]);

  const handleDelete = async () => {
    if (!book?.id || !confirm('Удалить эту книгу?')) return;
    try {
      await deleteBook(book.id);
      const slug = getLibrarySlug();
      router.push(slug ? `/lib/${slug}` : '/library');
    } catch {}
  };

  const handleSave = async (bookId: number, updates: Partial<Book>) => {
    setBook(await updateBook(bookId, updates));
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center h-64">
        <span className="loading loading-spinner loading-lg" />
      </div>
    );
  }

  if (!book) {
    return (
      <div className="text-center py-20">
        <p className="text-base-content/60 mb-4">Книга не найдена</p>
        <button className="btn btn-primary" onClick={() => router.back()}>
          Назад
        </button>
      </div>
    );
  }

  const dateAdded = book.dateAdded
    ? new Date(book.dateAdded * 1000).toLocaleDateString('ru-RU')
    : book.createdAt
      ? new Date(book.createdAt * 1000).toLocaleDateString('ru-RU')
      : null;

  const linearSections = sections.filter((s) => s.isLinear);

  return (
    <div className="min-h-screen bg-base-200/50">
      <TopBar>
        <button
          className="btn btn-ghost btn-sm gap-1 text-base-content/60 hover:text-base-content"
          onClick={() => router.back()}
        >
          <MdArrowBack size={18} />
          Назад
        </button>
      </TopBar>
      <div className="px-4 pb-6 pt-2">
      <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-8 lg:gap-12">
        {/* Левая колонка: обложка + действия */}
        <div className="space-y-4">
          {/* Обложка */}
          <div
            className={`w-full aspect-[2/3] rounded-lg shadow-md overflow-hidden ${book.coverPath || coverVariants.length > 0 ? 'cursor-zoom-in' : ''}`}
            onClick={() => (book.coverPath || coverVariants.length > 0) && openLightbox()}
          >
            <RawImage
              src={`/api/covers/${book.id}`}
              alt={book.title}
              className="w-full h-full object-cover"
              onLoad={(e) => {
                const sibling = (e.target as HTMLImageElement).nextElementSibling as HTMLElement;
                if (sibling) sibling.style.display = 'none';
              }}
              onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
            />
            <div className="w-full h-full">
              <BookCoverPlaceholder title={book.title} author={book.authors?.join(', ') || book.author} />
            </div>
          </div>

          {/* Закладка + прогресс чтения */}
          {book.id != null && (
            <div className="space-y-1.5">
              <BookmarkButton bookId={book.id} size="md" fullWidth />
              {readingProgress && (
                <div className="px-1">
                  <div className="flex items-center justify-between text-xs text-base-content/60 mb-1">
                    <span>{readingProgress.isCompleted ? 'Дочитано' : 'Прогресс чтения'}</span>
                    <span className="font-medium text-base-content/80">
                      {readingProgress.isCompleted ? '100%' : `${Math.round(readingProgress.fraction * 100)}%`}
                    </span>
                  </div>
                  <div className="w-full h-2 bg-base-200 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${readingProgress.isCompleted ? 'bg-primary' : 'bg-success'}`}
                      style={{ width: `${readingProgress.isCompleted ? 100 : Math.round(readingProgress.fraction * 100)}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Читать (с dropdown выбора формата если их несколько) */}
          {book.formats && book.formats.length > 1 ? (
            <div className="flex gap-1 w-full">
              <a
                href={`/reader/${book.id}`}
                className="btn btn-success flex-1 text-base font-semibold text-white"
                onClick={(e) => {
                  if (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) return;
                  e.preventDefault();
                  router.push(`/reader/${book.id}`);
                }}
              >
                <MdMenuBook size={20} />
                Читать книгу
              </a>
              <div className="dropdown dropdown-end">
                <button
                  tabIndex={0}
                  className="btn btn-success text-white px-2"
                  title="Выбрать формат"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M7 10l5 5 5-5z"/>
                  </svg>
                </button>
                <ul tabIndex={0} className="dropdown-content menu bg-base-100 rounded-box shadow-lg border border-base-300 z-50 w-36 p-1 mt-1">
                  {book.formats.map((fmt) => (
                    <li key={fmt}>
                      <a
                        href={`/reader/${book.id}?format=${fmt.toLowerCase()}`}
                        className="flex items-center gap-2 text-sm"
                        onClick={(e) => {
                          if (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) return;
                          e.preventDefault();
                          router.push(`/reader/${book.id}?format=${fmt.toLowerCase()}`);
                        }}
                      >
                        <span className={`badge badge-xs ${FORMAT_BADGE[fmt.toUpperCase()] ?? 'badge-ghost'}`} />
                        {fmt.toLowerCase()}
                        {fmt.toUpperCase() === book.primaryFormat && (
                          <span className="text-base-content/40 text-xs ml-auto">осн.</span>
                        )}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ) : (
            <a
              href={`/reader/${book.id}`}
              className="btn btn-success w-full text-base font-semibold text-white"
              onClick={(e) => {
                if (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) return;
                e.preventDefault();
                router.push(`/reader/${book.id}`);
              }}
            >
              <MdMenuBook size={20} />
              Читать книгу
            </a>
          )}

          {/* Скачать (с dropdown если несколько форматов) */}
          {book.formats && book.formats.length > 1 ? (
            <div className="flex gap-1 w-full">
              <a
                href={`/api/books/${book.id}/file`}
                download
                className="btn btn-outline flex-1"
              >
                <MdDownload size={18} />
                Скачать файл
              </a>
              <div className="dropdown dropdown-end">
                <button
                  tabIndex={0}
                  className="btn btn-outline px-2"
                  title="Выбрать формат для скачивания"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M7 10l5 5 5-5z"/>
                  </svg>
                </button>
                <ul tabIndex={0} className="dropdown-content menu bg-base-100 rounded-box shadow-lg border border-base-300 z-50 w-36 p-1 mt-1">
                  {book.formats.map((fmt) => (
                    <li key={fmt}>
                      <a
                        href={`/api/books/${book.id}/file?format=${fmt.toLowerCase()}`}
                        download
                        className="flex items-center gap-2 text-sm"
                      >
                        <span className={`badge badge-xs ${FORMAT_BADGE[fmt.toUpperCase()] ?? 'badge-ghost'}`} />
                        {fmt.toLowerCase()}
                        {fmt.toUpperCase() === book.primaryFormat && (
                          <span className="text-base-content/40 text-xs ml-auto">осн.</span>
                        )}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ) : (
            <a
              href={`/api/books/${book.id}/file`}
              download
              className="btn btn-outline w-full"
            >
              <MdDownload size={18} />
              Скачать файл
            </a>
          )}

          {/* Редактировать (только admin) */}
          {isAdmin && (
            <button
              className="btn btn-outline w-full"
              onClick={() => setEditOpen(true)}
            >
              <MdEdit size={18} />
              Редактировать
            </button>
          )}

          {/* Удалить */}
          <button
            className="btn btn-ghost w-full text-error hover:bg-error/10"
            onClick={handleDelete}
          >
            <MdDelete size={18} />
            Удалить книгу
          </button>

          {/* Статистика под обложкой */}
          {(book.rating != null || (book.ageRestriction != null && book.ageRestriction > 0)) && (
            <div className="flex items-center justify-around text-sm text-base-content/50 pt-3 border-t border-base-200">
              {book.rating != null && (
                <span className="flex items-center gap-1 text-warning">
                  <MdStar size={16} />
                  {book.rating}/5
                </span>
              )}
              {book.ageRestriction != null && book.ageRestriction > 0 && (
                <span className="badge badge-outline badge-sm text-error border-error">
                  {book.ageRestriction}+
                </span>
              )}
            </div>
          )}
        </div>

        {/* Правая колонка: инфо + табы */}
        <div className="space-y-4">
          {/* Заголовок */}
          <h1 className="text-3xl font-bold leading-tight text-base-content">
            {book.title}
          </h1>

          {/* Серии */}
          {(() => {
            const list = book.seriesList && book.seriesList.length > 0
              ? book.seriesList
              : book.series ? [{ name: book.series, index: book.seriesIndex, position: 0 }] : [];
            if (list.length === 0) return null;
            return (
              <p className="text-sm text-base-content/50">
                {list.length === 1 ? 'Серия' : 'Серии'}:{' '}
                {list.map((s, i) => (
                  <span key={s.name}>
                    <a
                      href={getFilterUrl('series', s.name)}
                      className="text-info hover:underline hover:text-info/80 transition-colors"
                      onClick={(e) => filterBy('series', s.name, e)}
                    >
                      {s.name}
                      {s.index != null && ` (книга ${s.index})`}
                    </a>
                    {i < list.length - 1 && <span className="text-base-content/30">, </span>}
                  </span>
                ))}
              </p>
            );
          })()}

          {/* Автор */}
          {(book.authors?.length || book.author) && (
            <div className="flex flex-wrap gap-x-2 gap-y-0.5">
              {(book.authors && book.authors.length > 1 ? book.authors : [book.author].filter(Boolean)).map((a, i) => (
                <a
                  key={i}
                  href={getFilterUrl('author', a!)}
                  className="text-info text-base hover:underline hover:text-info/80 transition-colors text-left"
                  onClick={(e) => filterBy('author', a!, e)}
                >
                  {a}{i < (book.authors?.length ?? 1) - 1 ? ',' : ''}
                </a>
              ))}
            </div>
          )}

          {/* Жанры */}
          {book.genres && book.genres.length > 0 && (
            <div className="flex flex-wrap gap-x-1">
              {book.genres.map((genre, i) => (
                <span key={genre} className="text-sm">
                  <a
                    href={getFilterUrl('genre', genre)}
                    className="text-info hover:underline hover:text-info/80 transition-colors"
                    onClick={(e) => filterBy('genre', genre, e)}
                  >
                    {genre}
                  </a>
                  {i < book.genres!.length - 1 && (
                    <span className="text-base-content/30 mx-1">/</span>
                  )}
                </span>
              ))}
            </div>
          )}

          {/* Метаданные */}
          <div className="flex flex-wrap items-center gap-3 text-sm text-base-content/50">
            {book.primaryFormat && (
              <span className={`badge badge-sm ${FORMAT_BADGE[book.primaryFormat] ?? 'badge-ghost'}`}>
                {book.primaryFormat.toLowerCase()}
              </span>
            )}
            {book.year != null && (
              <span className="flex items-center gap-1" title="Год написания">
                <MdEdit size={14} />
                {book.year}
              </span>
            )}
            {book.pages != null && (
              <span className="flex items-center gap-1">
                <MdMenuBook size={14} />
                {book.pages} стр.
              </span>
            )}
            {book.language && (
              <span className="uppercase text-xs tracking-wide">{book.language}</span>
            )}
            {dateAdded && (
              <span className="flex items-center gap-1" title="Дата загрузки">
                <MdFileDownload size={14} />
                {dateAdded}
              </span>
            )}
          </div>

          {/* Теги */}
          {book.tags && book.tags.length > 0 && (
            <div className="text-sm">
              {book.tags.map((tag, i) => (
                <span key={tag}>
                  <a
                    href={getFilterUrl('tag', tag)}
                    className="text-info hover:underline hover:text-info/80 transition-colors"
                    onClick={(e) => filterBy('tag', tag, e)}
                  >
                    {tag}
                  </a>
                  {i < book.tags!.length - 1 && <span className="text-base-content/30">, </span>}
                </span>
              ))}
            </div>
          )}


          {/* Разделитель */}
          <div className="border-t border-base-200 pt-4">
            {/* Табы */}
            <div className="flex border-b border-base-200 mb-4 overflow-x-auto">
              {(['annotation', 'contents', 'materials', 'statistics'] as Tab[]).map((tab) => {
                const labels: Record<Tab, string> = {
                  annotation: 'Аннотация',
                  contents: 'Оглавление',
                  materials: 'Материалы',
                  statistics: 'Статистика',
                };
                return (
                  <button
                    key={tab}
                    className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                      activeTab === tab
                        ? 'border-info text-info'
                        : 'border-transparent text-base-content/50 hover:text-base-content'
                    }`}
                    onClick={() => setActiveTab(tab)}
                  >
                    {labels[tab]}
                  </button>
                );
              })}
            </div>

            {/* Контент таба: Аннотация */}
            {activeTab === 'annotation' && (
              <div className="text-base-content/80 leading-relaxed whitespace-pre-line text-sm">
                {book.description || (
                  <span className="text-base-content/40 italic">Описание отсутствует</span>
                )}
              </div>
            )}

            {/* Контент таба: Оглавление */}
            {activeTab === 'contents' && (
              <div>
                {linearSections.length === 0 ? (
                  <p className="text-base-content/40 italic text-sm py-4">
                    Оглавление недоступно
                  </p>
                ) : (
                  <div className="space-y-0">
                    {linearSections.map((section) => (
                      <a
                        key={section.id}
                        href={`/reader/${book.id}?section=${section.index}`}
                        className="block py-2.5 border-b border-base-200 hover:text-info hover:bg-info/10 -mx-2 px-2 rounded transition-colors"
                        style={{ paddingLeft: `${(section.level ?? 0) * 16 + 8}px` }}
                        onClick={(e) => {
                          if (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) return;
                          e.preventDefault();
                          router.push(`/reader/${book.id}?section=${section.index}`);
                        }}
                      >
                        <span className="text-sm">{section.title}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Контент таба: Материалы */}
            {activeTab === 'materials' && book.id != null && (
              <MaterialsManager bookId={book.id} sections={sections} />
            )}

            {/* Контент таба: Статистика */}
            {activeTab === 'statistics' && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                {book.rating != null && (
                  <div className="card bg-base-100 shadow-sm p-4 text-center">
                    <MdStar size={24} className="mx-auto text-warning mb-1" />
                    <div className="text-2xl font-bold">{book.rating}/5</div>
                    <div className="text-xs text-base-content/50">Рейтинг</div>
                  </div>
                )}
                {book.pages != null && (
                  <div className="card bg-base-100 shadow-sm p-4 text-center">
                    <MdMenuBook size={24} className="mx-auto text-base-content/30 mb-1" />
                    <div className="text-2xl font-bold">{book.pages}</div>
                    <div className="text-xs text-base-content/50">Страниц</div>
                  </div>
                )}
                {book.totalFileSize != null && (
                  <div className="card bg-base-100 shadow-sm p-4 text-center">
                    <MdDownload size={24} className="mx-auto text-base-content/30 mb-1" />
                    <div className="text-2xl font-bold">
                      {book.totalFileSize >= 1024 * 1024
                        ? `${(book.totalFileSize / 1024 / 1024).toFixed(1)}MB`
                        : `${Math.round(book.totalFileSize / 1024)}KB`}
                    </div>
                    <div className="text-xs text-base-content/50">Размер файла</div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <EditBookModal
        book={book}
        isOpen={editOpen}
        onClose={() => setEditOpen(false)}
        onSave={handleSave}
        sections={sections}
        libraryId={libraries.find(l => l.slug === getLibrarySlug())?.id}
      />

      {/* Лайтбокс обложки */}
      {coverOpen && (() => {
        const activeUrl = coverVariants.length > 0
          ? coverVariants[coverIndex].url
          : `/api/covers/${book.id}`;
        const activeLabel = coverVariants.length > 0
          ? coverVariants[coverIndex].label
          : undefined;
        return (
          <div
            className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/85 backdrop-blur-sm"
            onClick={closeLightbox}
          >
            {/* Изображение */}
            <div className="relative flex items-center justify-center w-full h-full" onClick={(e) => e.stopPropagation()}>
              {/* Стрелка влево */}
              {coverVariants.length > 1 && (
                <button
                  className="absolute left-4 z-10 btn btn-circle bg-black/50 border-0 text-white hover:bg-black/70"
                  onClick={prevCover}
                >
                  <MdChevronLeft size={28} />
                </button>
              )}

              <RawImage
                key={activeUrl}
                src={activeUrl}
                alt={book.title}
                className="max-h-[80vh] max-w-[80vw] rounded-lg shadow-2xl object-contain transition-transform duration-200 cursor-zoom-out"
                style={{ transform: `scale(${coverZoom})` }}
                onClick={closeLightbox}
              />

              {/* Стрелка вправо */}
              {coverVariants.length > 1 && (
                <button
                  className="absolute right-4 z-10 btn btn-circle bg-black/50 border-0 text-white hover:bg-black/70"
                  onClick={nextCover}
                >
                  <MdChevronRight size={28} />
                </button>
              )}
            </div>

            {/* Нижняя панель: подпись + зум + миниатюры */}
            <div
              className="absolute bottom-0 left-0 right-0 flex flex-col items-center gap-3 pb-5 pt-4 bg-gradient-to-t from-black/70 to-transparent"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Миниатюры вариантов */}
              {coverVariants.length > 1 && (
                <div className="flex gap-2 max-w-full overflow-x-auto px-4">
                  {coverVariants.map((v, i) => (
                    <button
                      key={v.url}
                      onClick={() => { setCoverIndex(i); setCoverZoom(1); }}
                      className={`shrink-0 w-12 h-16 rounded overflow-hidden border-2 transition-all ${
                        i === coverIndex ? 'border-white scale-110' : 'border-white/30 opacity-60 hover:opacity-90'
                      }`}
                      title={v.label}
                    >
                      <RawImage src={v.url} alt={v.label} className="w-full h-full object-cover" />
                    </button>
                  ))}
                </div>
              )}

              {/* Подпись + счётчик */}
              {(activeLabel || coverVariants.length > 1) && (
                <div className="text-white/70 text-sm text-center">
                  {activeLabel && <span>{activeLabel}</span>}
                  {coverVariants.length > 1 && (
                    <span className="ml-2 text-white/40">{coverIndex + 1} / {coverVariants.length}</span>
                  )}
                </div>
              )}

              {/* Зум */}
              <div className="flex gap-2">
                <button
                  className="btn btn-circle btn-sm bg-black/50 border-0 text-white hover:bg-black/70"
                  onClick={() => setCoverZoom((z) => Math.max(0.25, z - 0.25))}
                >
                  <MdZoomOut size={18} />
                </button>
                <button
                  className="btn btn-sm bg-black/50 border-0 text-white hover:bg-black/70 min-w-[3.5rem]"
                  onClick={() => setCoverZoom(1)}
                >
                  {Math.round(coverZoom * 100)}%
                </button>
                <button
                  className="btn btn-circle btn-sm bg-black/50 border-0 text-white hover:bg-black/70"
                  onClick={() => setCoverZoom((z) => Math.min(5, z + 0.25))}
                >
                  <MdZoomIn size={18} />
                </button>
              </div>
            </div>

            {/* Закрыть */}
            <button
              className="absolute top-4 right-4 btn btn-circle btn-sm bg-black/50 border-0 text-white hover:bg-black/70"
              onClick={closeLightbox}
            >
              ✕
            </button>
          </div>
        );
      })()}
      </div>
    </div>
  );
}
