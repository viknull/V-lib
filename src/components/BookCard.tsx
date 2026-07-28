'use client';

import { memo, type MouseEvent } from 'react';
import Link from 'next/link';
import { Book, ReadingListStatus } from '@/types';
import { MdDelete, MdStar, MdMenuBook, MdEdit, MdFileDownload, MdBookmark } from 'react-icons/md';
import BookCoverPlaceholder from '@/components/BookCoverPlaceholder';
import LazyCover, { type CoverLoadingStrategy } from '@/components/LazyCover';
import { formatBookRating } from '@/utils/rating';

const BOOKMARK_BG: Record<ReadingListStatus, string> = {
  reading: 'bg-success text-success-content',
  want_to_read: 'bg-info text-info-content',
  read: 'bg-primary text-primary-content',
  not_interested: 'bg-base-300 text-base-content/60',
};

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

interface BookCardProps {
  book: Book;
  viewMode?: 'grid' | 'list';
  href: string;
  onClick?: (id: number) => void;
  onDelete?: (id: number) => void;
  showProgress?: number; // 0–100
  bookmarkStatus?: ReadingListStatus | null;
  coverLoadingStrategy?: CoverLoadingStrategy;
}

function BookCard({
  book,
  viewMode = 'grid',
  href,
  onClick,
  onDelete,
  showProgress,
  bookmarkStatus,
  coverLoadingStrategy = 'eager',
}: BookCardProps) {
  const handleDeleteClick = (event: MouseEvent<HTMLButtonElement>) => {
    // The delete button is rendered inside the card link. Stopping React
    // propagation does not cancel the anchor's native navigation.
    event.preventDefault();
    event.stopPropagation();
    if (book.id) onDelete?.(book.id);
  };

  // Режим списка
  if (viewMode === 'list') {
    const dateAdded = book.dateAdded
      ? new Date(book.dateAdded * 1000).toLocaleDateString('ru-RU')
      : book.createdAt
        ? new Date(book.createdAt * 1000).toLocaleDateString('ru-RU')
        : null;

    return (
      <Link href={href} onClick={() => onClick?.(book.id!)} className="card bg-base-100 shadow-sm hover:shadow-md hover:bg-base-200/50 border border-base-200 transition-all cursor-pointer">
        <div className={`card-body grid grid-cols-[7rem_minmax(0,1fr)_auto] gap-4 p-4 ${book.description
          ? 'xl:grid-cols-[7rem_minmax(0,0.85fr)_minmax(18rem,1.15fr)_auto] xl:gap-x-6'
          : 'xl:grid-cols-[7rem_minmax(0,1fr)_auto]'}`}>
          {/* Обложка */}
          <div
            className="relative col-start-1 row-start-1 h-40 w-28 shrink-0 overflow-hidden rounded"
          >
            <div className="w-full h-full">
              <BookCoverPlaceholder title={book.title} author={book.authors?.join(', ') || book.author} />
            </div>
            <LazyCover
              bookId={book.id!}
              coverVersion={book.updatedAt}
              loadingStrategy={coverLoadingStrategy}
              alt={book.title}
              sizes="112px"
              className="absolute inset-0 w-full h-full object-cover"
            />
            {/* Формат */}
            <div className="absolute bottom-1.5 left-1.5">
              <span className={`badge ${(book.primaryFormat && formatColors[formatNames[book.primaryFormat] ?? '']) || 'badge-ghost'} badge-sm`}>
                {(book.primaryFormat && formatNames[book.primaryFormat]) ?? book.primaryFormat}
              </span>
            </div>
          </div>

          {/* Основная информация. */}
          <div className="col-start-2 row-start-1 min-w-0">
            <div className="min-w-0">
                {/* Серия */}
                {book.series && (
                  <p className="text-xs text-primary mb-0.5 truncate">{book.series}</p>
                )}

                {/* Заголовок и автор */}
                <h3 className="font-bold text-base leading-snug line-clamp-2 hover:text-primary transition-colors mb-0.5">
                  {book.title}
                </h3>
                {(book.authors?.length || book.author) && (
                  <p className="text-sm text-base-content/60 mb-2">
                    {book.authors && book.authors.length > 1
                      ? book.authors.join(', ')
                      : book.author}
                  </p>
                )}

                {/* Жанры */}
                {book.genres && book.genres.length > 0 && (
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 mb-2">
                    {book.genres.slice(0, 4).map((genre) => (
                      <span key={genre} className="text-sm text-primary hover:underline cursor-default">
                        {genre}
                      </span>
                    ))}
                  </div>
                )}

                {/* Метаданные */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-base-content/50 mb-2">
                  {book.year != null && (
                    <span className="flex items-center gap-1">
                      <MdEdit size={13} />
                      {book.year}
                    </span>
                  )}
                  {book.pages != null && (
                    <span className="flex items-center gap-1">
                      <MdMenuBook size={13} />
                      {book.pages} стр.
                    </span>
                  )}
                  {dateAdded && (
                    <span className="flex items-center gap-1">
                      <MdFileDownload size={13} />
                      {dateAdded}
                    </span>
                  )}
                  {book.language && (
                    <span className="uppercase">{book.language}</span>
                  )}
                </div>

                {/* Теги */}
                {book.tags && book.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1 mb-2">
                    {book.tags.slice(0, 6).map((tag) => (
                      <span key={tag} className="badge badge-ghost badge-xs">#{tag}</span>
                    ))}
                    {book.tags.length > 6 && (
                      <span className="text-xs text-base-content/40">+{book.tags.length - 6}</span>
                    )}
                  </div>
                )}

                {/* Нижняя строка: рейтинг, просмотры, лайки */}
                <div className="flex items-center gap-4 text-sm text-base-content/50 mt-2">
                  {book.rating != null && (
                    <span className="flex items-center gap-1 text-warning">
                      <MdStar size={15} />
                      {formatBookRating(book.rating)}/5
                    </span>
                  )}
                </div>
              </div>
          </div>

          {/* На компактных экранах аннотация занимает отдельную полную строку,
              на широких — образует самостоятельную вторую колонку. */}
          {book.description && (
            <section className="col-span-3 border-t border-base-200 pt-2 xl:col-span-1 xl:col-start-3 xl:row-start-1 xl:border-t-0 xl:border-l xl:pl-6 xl:pt-0">
              <p className="catalog-list-annotation text-sm leading-relaxed text-base-content/65">
                {book.description}
              </p>
            </section>
          )}

          {/* Правые кнопки */}
          <div className={`col-start-3 row-start-1 flex shrink-0 flex-col items-center gap-1 ${book.description ? 'xl:col-start-4' : ''}`}>
            {bookmarkStatus && (
              <span className={`rounded-full p-0.5 shadow-sm ${BOOKMARK_BG[bookmarkStatus]}`} title={bookmarkStatus}>
                <MdBookmark size={16} />
              </span>
            )}
            {onDelete && <button
              className="btn btn-ghost btn-square btn-sm text-base-content/30 hover:text-error hover:bg-error/10"
              onClick={handleDeleteClick}
              title="Удалить книгу"
            >
              <MdDelete size={18} />
            </button>}
          </div>
        </div>
      </Link>
    );
  }

  // Режим сетки (по умолчанию)
  const primaryGenre = book.genres?.[0];

  return (
    <Link href={href} onClick={() => onClick?.(book.id!)} className="card bg-base-100 shadow-sm hover:shadow-md hover:bg-base-200/50 transition-all cursor-pointer group border border-base-200">
      <figure
        className="relative aspect-[2/3] overflow-hidden"
      >
        <div className="w-full h-full">
          <BookCoverPlaceholder title={book.title} author={book.authors?.join(', ') || book.author} />
        </div>
        <LazyCover
          bookId={book.id!}
          coverVersion={book.updatedAt}
          loadingStrategy={coverLoadingStrategy}
          alt={book.title}
          className="absolute inset-0 w-full h-full object-cover"
        />

        {/* Кнопка удаления — появляется при hover поверх закладки */}
        {onDelete && <div className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 transition-opacity z-20">
          <button
            className="btn btn-error btn-xs btn-square"
            onClick={handleDeleteClick}
            title="Удалить книгу"
          >
            <MdDelete size={14} />
          </button>
        </div>}

        {/* Формат */}
        <div className="absolute top-1.5 left-1.5 z-10">
          <span className={`badge ${(book.primaryFormat && formatColors[formatNames[book.primaryFormat] ?? '']) || 'badge-ghost'} badge-xs`}>
            {(book.primaryFormat && formatNames[book.primaryFormat]) ?? book.primaryFormat}
          </span>
        </div>

        {/* Закладка */}
        {bookmarkStatus && (
          <div className={`absolute bottom-1.5 left-1.5 z-10 rounded-full p-1 shadow-lg ${BOOKMARK_BG[bookmarkStatus]}`}>
            <MdBookmark size={20} />
          </div>
        )}

        {/* Прогресс чтения */}
        {showProgress !== undefined && showProgress > 0 && (
          <div className="absolute bottom-0 left-0 right-0 z-10">
            <div className="h-1.5 bg-black/40">
              <div
                className="h-full bg-success shadow-sm transition-all"
                style={{ width: `${Math.min(100, showProgress)}%` }}
              />
            </div>
          </div>
        )}
      </figure>

      <div className="card-body p-2.5 space-y-1">
        {/* Название */}
        <h3 className="font-semibold text-sm line-clamp-2 leading-tight group-hover:text-primary transition-colors" title={book.title}>
          {book.title}
        </h3>

        {/* Автор */}
        {(book.authors?.length || book.author) && (
          <p className="text-xs text-base-content/60 line-clamp-1" title={book.authors?.join(', ') || book.author}>
            {book.authors && book.authors.length > 1
              ? book.authors.join(', ')
              : book.author}
          </p>
        )}

        {/* Год + рейтинг */}
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1.5 min-w-0">
            {book.year != null && (
              <span className="text-[10px] text-base-content/50 shrink-0">{book.year}</span>
            )}
            {primaryGenre && (
              <span className="text-[10px] text-primary bg-primary/10 px-1.5 py-0.5 rounded truncate">
                {primaryGenre}
              </span>
            )}
          </div>
          {book.rating != null && (
            <span className="text-[10px] text-warning flex items-center gap-0.5 shrink-0">
              <MdStar size={10} />
              {formatBookRating(book.rating)}
            </span>
          )}
        </div>

        {/* Серия */}
        {book.series && (
          <p className="text-[10px] text-base-content/40 line-clamp-1 italic">
            {book.series}{book.seriesIndex != null ? ` #${book.seriesIndex}` : ''}
          </p>
        )}
      </div>
    </Link>
  );
}

export default memo(BookCard, (prev, next) =>
  prev.book.id === next.book.id &&
  prev.book.updatedAt === next.book.updatedAt &&
  // A grid result intentionally omits this field. Switching to list replaces
  // the same book ids with annotation-enriched DTOs, which must re-render.
  prev.book.description === next.book.description &&
  prev.viewMode === next.viewMode &&
  prev.showProgress === next.showProgress &&
  prev.bookmarkStatus === next.bookmarkStatus &&
  prev.coverLoadingStrategy === next.coverLoadingStrategy
);
