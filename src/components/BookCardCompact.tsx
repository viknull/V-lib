'use client';

import { Book } from '@/types';
import { MdDelete, MdStar } from 'react-icons/md';
import BookCoverPlaceholder from '@/components/BookCoverPlaceholder';
import LazyCover from '@/components/LazyCover';
import { formatBookRating } from '@/utils/rating';

interface BookCardCompactProps {
  book: Book;
  onClick: () => void;
  onDelete: (id: number) => void;
  showProgress?: number; // Прогресс чтения 0-100
}

export default function BookCardCompact({ book, onClick, onDelete, showProgress }: BookCardCompactProps) {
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
    md: 'badge-ghost',
    djvu: 'badge-info',
  };

  const primaryGenre = book.genres?.[0];

  return (
    <div className="card bg-base-100 shadow-sm hover:shadow-lg transition-all cursor-pointer group border border-base-200 hover:border-primary/50">
      {/* Обложка */}
      <div className="relative" onClick={onClick}>
        <div className="aspect-[3/4] bg-base-200 overflow-hidden">
          <div className="w-full h-full">
            <BookCoverPlaceholder title={book.title} author={book.authors?.join(', ') || book.author} />
          </div>
          {book.coverPath && (
            <LazyCover bookId={book.id!} coverVersion={book.updatedAt} alt={book.title} className="absolute inset-0 w-full h-full object-cover transition-transform duration-300 group-hover:scale-105" />
          )}
        </div>

        {/* Формат */}
        <div className="absolute top-1 left-1">
          <span className={`badge ${(book.primaryFormat && formatColors[formatNames[book.primaryFormat] ?? '']) || 'badge-ghost'} badge-xs text-[10px]`}>
            {(book.primaryFormat && formatNames[book.primaryFormat]) ?? book.primaryFormat}
          </span>
        </div>

        {/* Кнопка удаления */}
        <div className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 transition-opacity">
          <button
            className="btn btn-error btn-sm btn-square"
            onClick={(e) => {
              e.stopPropagation();
              if (book.id) onDelete(book.id);
            }}
            title="Удалить книгу"
          >
            <MdDelete size={14} />
          </button>
        </div>

        {/* Прогресс чтения */}
        {showProgress !== undefined && showProgress > 0 && (
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-base-300">
            <div
              className="h-full bg-primary transition-all"
              style={{ width: `${Math.min(100, showProgress)}%` }}
            />
          </div>
        )}
      </div>

      {/* Информация */}
      <div className="card-body p-2 space-y-1" onClick={onClick}>
        {/* Название */}
        <h3 className="font-medium text-xs line-clamp-2 leading-tight" title={book.title}>
          {book.title}
        </h3>

        {/* Автор */}
        {(book.authors?.length || book.author) && (
          <p className="text-[10px] text-base-content/70 line-clamp-1" title={book.authors?.join(', ') || book.author}>
            {book.authors && book.authors.length > 1
              ? book.authors.join(', ')
              : book.author}
          </p>
        )}

        {/* Год + жанр + рейтинг */}
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1 min-w-0">
            {book.year != null && (
              <span className="text-[9px] text-base-content/50 shrink-0">{book.year}</span>
            )}
            {primaryGenre && (
              <span className="text-[9px] text-primary bg-primary/10 px-1 rounded truncate" title={primaryGenre}>
                {primaryGenre.substring(0, 15)}{primaryGenre.length > 15 ? '…' : ''}
              </span>
            )}
          </div>
          {book.rating && (
            <span className="text-[10px] text-warning flex items-center gap-0.5">
              <MdStar size={8} fill="currentColor" />
              {formatBookRating(book.rating)}
            </span>
          )}
        </div>

        {/* Серия */}
        {book.series && (
          <p className="text-[9px] text-base-content/50 line-clamp-1 italic" title={book.series}>
            {book.series}{book.seriesIndex ? ` #${book.seriesIndex}` : ''}
          </p>
        )}
      </div>
    </div>
  );
}
