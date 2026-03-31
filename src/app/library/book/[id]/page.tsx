'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Book, BookSection } from '@/types';
import {
  MdArrowBack,
  MdMenuBook,
  MdStar,
  MdCalendarToday,
  MdDelete,
  MdDownload,
  MdEdit,
  MdZoomIn,
  MdZoomOut,
  MdFileDownload,
} from 'react-icons/md';
import EditBookModal from '@/components/EditBookModal';
import BookCoverPlaceholder from '@/components/BookCoverPlaceholder';
import MaterialsManager from '@/components/MaterialsManager';
import { MdAttachFile } from 'react-icons/md';
import { useLibraryFiltersStore } from '@/store/libraryFiltersStore';
import { useLibrariesStore } from '@/store/librariesStore';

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
  const [isAdmin, setIsAdmin] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [coverOpen, setCoverOpen] = useState(false);
  const [coverZoom, setCoverZoom] = useState(1);

  const bookId = params.id as string;
  const librarySlug = params.librarySlug as string | undefined;
  const { setSelectedAuthors, setSelectedGenres, setSelectedTags, setSelectedSeries } = useLibraryFiltersStore();
  const { libraries, fetchLibraries } = useLibrariesStore();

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
    if (type === 'author') setSelectedAuthors([value]);
    else if (type === 'genre') setSelectedGenres([value]);
    else if (type === 'tag') setSelectedTags([value]);
    else if (type === 'series') setSelectedSeries([value]);
    const slug = getLibrarySlug();
    router.push(slug ? `/lib/${slug}` : '/library');
  };

  useEffect(() => {
    if (!bookId) return;
    Promise.all([
      fetch(`/api/books/${bookId}`).then((r) => r.json()),
      fetch(`/api/books/${bookId}/sections`).then((r) => r.json()),
      fetch('/api/auth/me').then((r) => r.json()),
    ]).then(([bookData, sectionsData, meData]) => {
      setBook(bookData.book ?? null);
      setSections(sectionsData.sections ?? []);
      setIsAdmin(meData.user?.username === 'admin');
    }).finally(() => setLoading(false));
  }, [bookId]);

  const handleDelete = async () => {
    if (!book?.id || !confirm('Удалить эту книгу?')) return;
    const res = await fetch(`/api/books/${book.id}`, { method: 'DELETE' });
    if (res.ok) {
      const slug = getLibrarySlug();
      router.push(slug ? `/lib/${slug}` : '/library');
    }
  };

  const handleSave = async (bookId: number, updates: Partial<Book>) => {
    const res = await fetch(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
    if (!res.ok) throw new Error('Save failed');
    const data = await res.json();
    setBook(data.book);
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
    <div className="min-h-screen bg-base-200/50 -m-4 p-6">
      {/* Кнопка назад */}
      <button
        className="btn btn-ghost btn-sm gap-1 mb-6 text-base-content/60 hover:text-base-content"
        onClick={() => router.back()}
      >
        <MdArrowBack size={18} />
        Назад
      </button>

      <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-8 lg:gap-12">
        {/* Левая колонка: обложка + действия */}
        <div className="space-y-4">
          {/* Обложка */}
          <div
            className={`w-full aspect-[2/3] rounded-lg shadow-md overflow-hidden ${book.coverPath ? 'cursor-zoom-in' : ''}`}
            onClick={() => book.coverPath && setCoverOpen(true)}
          >
            <img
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

          {/* Читать */}
          <a
            href={`/reader/${book.id}`}
            className="btn btn-success w-full text-base font-semibold"
            onClick={(e) => {
              if (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) return;
              e.preventDefault();
              router.push(`/reader/${book.id}`);
            }}
          >
            <MdMenuBook size={20} />
            Читать книгу
          </a>

          {/* Скачать */}
          <a
            href={`/api/books/${book.id}/file`}
            download
            className="btn btn-outline w-full"
          >
            <MdDownload size={18} />
            Скачать файл
          </a>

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
                  {book.rating}/10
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

          {/* Серия */}
          {book.series && (
            <p className="text-sm text-base-content/50">
              Серия:{' '}
              <a
                href={getFilterUrl('series', book.series!)}
                className="text-info hover:underline hover:text-info/80 transition-colors"
                onClick={(e) => filterBy('series', book.series!, e)}
              >
                {book.series}
                {book.seriesIndex != null && ` (книга ${book.seriesIndex})`}
              </a>
            </p>
          )}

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
                    <div className="text-2xl font-bold">{book.rating}/10</div>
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
      />

      {/* Лайтбокс обложки */}
      {coverOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm cursor-zoom-out"
          onClick={() => { setCoverOpen(false); setCoverZoom(1); }}
        >
          <img
            src={`/api/covers/${book.id}`}
            alt={book.title}
            className="max-h-[90vh] max-w-[90vw] rounded-lg shadow-2xl object-contain transition-transform duration-200"
            style={{ transform: `scale(${coverZoom})` }}
            onClick={(e) => e.stopPropagation()}
          />
          <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex gap-2" onClick={(e) => e.stopPropagation()}>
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
          <button
            className="absolute top-4 right-4 btn btn-circle btn-sm bg-black/50 border-0 text-white hover:bg-black/70"
            onClick={() => { setCoverOpen(false); setCoverZoom(1); }}
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
