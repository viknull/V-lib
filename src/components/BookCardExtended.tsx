'use client';

import { Book } from '@/types';
import { MdDelete, MdBook, MdStar, MdAdd, MdAccessTime, MdCheckCircle, MdPauseCircle, MdRemoveCircle, MdEdit, MdFileDownload } from 'react-icons/md';
import BookCoverPlaceholder from '@/components/BookCoverPlaceholder';
import LazyCover from '@/components/LazyCover';
import { useState } from 'react';

interface BookCardExtendedProps {
  book: Book;
  onClick: () => void;
  onDelete: (id: number) => void;
  showProgress?: number;
  onLibraryChange?: (bookId: number, status: string) => void;
}

type LibraryStatus = 'reading' | 'planned' | 'finished' | 'disliked' | 'none';

export default function BookCardExtended({ book, onClick, onDelete, showProgress, onLibraryChange }: BookCardExtendedProps) {
  const [libraryStatus, setLibraryStatus] = useState<LibraryStatus>('none');
  const [showDropdown, setShowDropdown] = useState(false);

  const formatNames: Record<string, string> = {
    EPUB: 'epub',
    FB2: 'fb2',
    FBZ: 'fbz',
    PDF: 'pdf',
    MOBI: 'mobi',
    AZW: 'azw',
    AZW3: 'azw3',
    CBZ: 'cbz',
    TXT: 'txt',
    MD: 'md',
    DJVU: 'djvu',
  };

  const formatColors: Record<string, string> = {
    epub: 'badge-primary',
    fb2: 'badge-secondary',
    fbz: 'badge-secondary',
    pdf: 'badge-error',
    mobi: 'badge-warning',
    azw: 'badge-warning',
    azw3: 'badge-warning',
    cbz: 'badge-accent',
    txt: 'badge-ghost',
    djvu: 'badge-info',
    md: 'badge-ghost',
  };

  // Форматирование размера в КБ/МБ
  const formatSize = (bytes?: number) => {
    if (!bytes) return '';
    if (bytes < 1024 * 1024) {
      return Math.round(bytes / 1024) + ' КБ';
    }
    return (bytes / (1024 * 1024)).toFixed(1) + ' МБ';
  };

  // Вычисление авторских листов (1 а.л. = 40 000 знаков)
  const calcAuthorSheets = () => {
    const fileSize = book.totalFileSize || 0;
    // Грубая оценка: 1 байт ≈ 1 символ для текстовых форматов
    const sheets = (fileSize / 40000).toFixed(2);
    return parseFloat(sheets) < 1 ? '<1' : sheets;
  };

  // Форматирование даты
  const formatDate = (timestamp?: number) => {
    if (!timestamp) return '';
    const date = new Date(timestamp * 1000);
    const now = new Date();
    const diff = now.getTime() - date.getTime();
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    
    if (days === 0) return 'сегодня';
    if (days === 1) return 'вчера';
    if (days < 7) return `${days} дн. назад`;
    return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  };

  const handleLibrarySelect = (status: LibraryStatus) => {
    setLibraryStatus(status);
    setShowDropdown(false);
    if (onLibraryChange && book.id) {
      onLibraryChange(book.id, status);
    }
  };

  const getLibraryButtonConfig = () => {
    switch (libraryStatus) {
      case 'reading':
        return { icon: MdAccessTime, text: 'Читаю', color: 'text-primary' };
      case 'planned':
        return { icon: MdPauseCircle, text: 'Отложено', color: 'text-warning' };
      case 'finished':
        return { icon: MdCheckCircle, text: 'Прочитано', color: 'text-success' };
      case 'disliked':
        return { icon: MdRemoveCircle, text: 'Не интересно', color: 'text-error' };
      default:
        return { icon: MdAdd, text: 'В библиотеку', color: '' };
    }
  };

  const libConfig = getLibraryButtonConfig();
  const LibIcon = libConfig.icon;

  return (
    <div className="book-row bg-base-100 rounded-lg shadow-sm hover:shadow-xl transition-all border border-base-200 hover:border-primary/30 overflow-hidden">
      {/* Обложка */}
      <div className="book-cover-wrapper flex-shrink-0">
        <div className="book-cover relative aspect-[3/4] w-32 md:w-40 bg-base-200 overflow-hidden" onClick={onClick}>
          <div className="w-full h-full">
            <BookCoverPlaceholder title={book.title} author={book.authors?.join(', ') || book.author} />
          </div>
          {book.coverPath && (
            <LazyCover bookId={book.id!} alt={book.title} className="absolute inset-0 w-full h-full object-cover fade-box" />
          )}

          {/* Формат */}
          <div className="absolute bottom-0 left-0 right-0 bg-neutral text-neutral-content text-[10px] py-1 text-center">
            {book.primaryFormat && formatNames[book.primaryFormat]}
          </div>

          {/* Прогресс */}
          {showProgress !== undefined && showProgress > 0 && (
            <div className="absolute bottom-0 left-0 right-0 h-1 bg-base-300">
              <div
                className="h-full bg-primary transition-all"
                style={{ width: `${Math.min(100, showProgress)}%` }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Контент */}
      <div className="book-row-content flex-1 p-3 md:p-4 min-w-0">
        {/* Заголовок с кнопками действий */}
        <div className="flex items-start justify-between gap-2 mb-2">
          <h3 
            className="text-base md:text-lg font-semibold line-clamp-2 hover:text-primary cursor-pointer flex-1"
            onClick={onClick}
            title={book.title}
          >
            {book.title}
          </h3>
          
          <div className="flex items-center gap-1 flex-shrink-0">
            {/* Кнопка библиотеки */}
            <div className="dropdown dropdown-left">
              <button
                tabIndex={0}
                className={`btn btn-sm ${libraryStatus === 'disliked' ? 'btn-error' : 'btn-default'} gap-1`}
                onClick={() => setShowDropdown(!showDropdown)}
                onBlur={() => setTimeout(() => setShowDropdown(false), 200)}
              >
                <LibIcon size={16} />
                <span className="hidden lg:inline">{libConfig.text}</span>
              </button>
              <div 
                tabIndex={0} 
                className={`dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-52 ${showDropdown ? 'block' : 'hidden'}`}
              >
                <button onClick={() => handleLibrarySelect('reading')} className="gap-2">
                  <MdAccessTime className="text-primary" /> Читаю
                </button>
                <button onClick={() => handleLibrarySelect('planned')} className="gap-2">
                  <MdPauseCircle className="text-warning" /> Отложено на потом
                </button>
                <button onClick={() => handleLibrarySelect('finished')} className="gap-2">
                  <MdCheckCircle className="text-success" /> Прочитано
                </button>
                <button onClick={() => handleLibrarySelect('disliked')} className="gap-2">
                  <MdRemoveCircle className="text-error" /> Не интересно
                </button>
              </div>
            </div>

            {/* Кнопка удаления */}
            <button
              className="btn btn-error btn-sm btn-square"
              onClick={(e) => {
                e.stopPropagation();
                if (book.id) onDelete(book.id);
              }}
              title="Удалить книгу"
            >
              <MdDelete size={16} />
            </button>
          </div>
        </div>

        {/* Автор */}
        {(book.authors?.length || book.author) && (
          <div className="book-author text-sm text-base-content/80 mb-1">
            <span className="font-medium">
              {book.authors && book.authors.length > 1
                ? book.authors.join(', ')
                : book.author}
            </span>
          </div>
        )}

        {/* Жанры */}
        {book.genres && book.genres.length > 0 && (
          <div className="book-genres text-xs text-base-content/60 mb-2 flex flex-wrap gap-1">
            {book.genres.slice(0, 4).map((genre, i) => (
              <span key={genre} className="hover:text-primary cursor-pointer">
                {genre}{i < Math.min(book.genres?.length || 0, 4) - 1 && ','}
              </span>
            ))}
            {(book.genres?.length || 0) > 4 && (
              <span>+{(book.genres?.length || 0) - 4} ещё</span>
            )}
          </div>
        )}

        {/* Детали */}
        <div className="row book-details text-xs text-base-content/70 mb-2">
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {book.year != null && (
              <div className="flex items-center gap-1" title="Год написания">
                <MdEdit size={12} />
                <span>{book.year}</span>
              </div>
            )}
            {book.totalFileSize && (
              <div className="flex items-center gap-1">
                <MdBook size={12} />
                <span title="Размер файла">
                  {formatSize(book.totalFileSize)}
                </span>
                {book.totalFileSize && (
                  <>
                    {' '}· {calcAuthorSheets()} а.л.
                  </>
                )}
              </div>
            )}
            {book.dateAdded && (
              <div className="flex items-center gap-1" title="Дата загрузки">
                <MdFileDownload size={12} className="text-primary" />
                <span>{formatDate(book.dateAdded)}</span>
              </div>
            )}
          </div>
        </div>

        {/* Теги */}
        {book.tags && book.tags.length > 0 && (
          <div className="flex flex-wrap gap-1 mb-2">
            {book.tags.slice(0, 8).map((tag) => (
              <span key={tag} className="badge badge-ghost badge-xs">#{tag}</span>
            ))}
            {book.tags.length > 8 && (
              <span className="text-xs text-base-content/40">+{book.tags.length - 8}</span>
            )}
          </div>
        )}

        {/* Серия */}
        {book.series && (
          <div className="text-xs mb-2">
            <span className="text-muted">Цикл: </span>
            <span className="hover:text-primary cursor-pointer font-medium">
              {book.series}
              {book.seriesIndex && ` #${book.seriesIndex}`}
            </span>
          </div>
        )}

        {/* Статистика */}
        <div className="book-stats flex items-center gap-3 text-xs text-base-content/70 mb-2">
          {book.rating && (
            <span className="flex items-center gap-1 text-warning">
              <MdStar size={12} fill="currentColor" />
              {book.rating}/10
            </span>
          )}
        </div>

        {/* Описание/Аннотация */}
        {book.description && (
          <div className="annotation text-sm text-base-content/80 line-clamp-3 max-h-20 overflow-hidden">
            {book.description.replace(/<[^>]*>/g, '')}
          </div>
        )}
      </div>
    </div>
  );
}
