'use client';

import { memo, useEffect, useMemo } from 'react';
import { MdDelete, MdFileDownload, MdMenuBook, MdStar } from 'react-icons/md';
import BookCoverPlaceholder from '@/components/BookCoverPlaceholder';
import RawImage from '@/components/RawImage';
import { formatOfflineSize } from '@/offline/offlineBookStore';
import { getOfflineProgressPercent, type OfflineCatalogItem } from '@/offline/offlineCatalog';
import { formatBookRating } from '@/utils/rating';

const formatColors: Record<string, string> = {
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
  DJVU: 'badge-info',
};

interface OfflineBookCardProps {
  item: OfflineCatalogItem;
  viewMode: 'grid' | 'list';
  removing: boolean;
  onOpen: (bookId: number) => void;
  onRemove: (bookId: number) => void;
}

function formatSavedAt(value: number): string {
  return new Date(value).toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function OfflineCover({
  item,
  className = '',
}: {
  item: OfflineCatalogItem;
  className?: string;
}) {
  const coverBlob = item.record.coverBlob;
  const url = useMemo(() => (coverBlob ? URL.createObjectURL(coverBlob) : null), [coverBlob]);
  const book = item.book;
  const author = book.authors?.join(', ') || book.author;

  useEffect(() => {
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [url]);

  return (
    <div className={`relative overflow-hidden bg-base-300 ${className}`}>
      <BookCoverPlaceholder title={book.title} author={author} />
      {url ? (
        <RawImage src={url} alt={book.title} className="absolute inset-0 h-full w-full object-cover" />
      ) : null}
    </div>
  );
}

function OfflineBookCard({ item, viewMode, removing, onOpen, onRemove }: OfflineBookCardProps) {
  const book = item.book;
  const format = (book.primaryFormat ?? item.record.primaryFormat ?? book.formats?.[0] ?? 'file').toUpperCase();
  const author = book.authors?.length ? book.authors.join(', ') : book.author;
  const progress = getOfflineProgressPercent(item.progress);
  const isCompleted = item.progress?.isCompleted || (item.progress?.fraction ?? 0) >= 0.999;
  const savedAt = useMemo(() => formatSavedAt(item.record.savedAt), [item.record.savedAt]);

  if (viewMode === 'list') {
    return (
      <article className="card border border-base-200 bg-base-100 shadow-sm transition-all hover:bg-base-200/50 hover:shadow-md">
        <div className="card-body flex-row gap-4 p-4">
          <button
            type="button"
            className="relative h-40 w-28 shrink-0 overflow-hidden rounded text-left"
            onClick={() => onOpen(item.record.bookId)}
          >
            <OfflineCover item={item} className="h-full w-full" />
            <span className={`badge ${formatColors[format] ?? 'badge-ghost'} badge-sm absolute bottom-1.5 left-1.5`}>
              {format.toLowerCase()}
            </span>
            {progress ? (
              <span className="absolute bottom-0 left-0 right-0 h-1.5 bg-black/30">
                <span className="block h-full bg-success" style={{ width: `${progress}%` }} />
              </span>
            ) : null}
            {isCompleted ? <span className="absolute bottom-0 left-0 right-0 h-1.5 bg-primary/80" /> : null}
          </button>

          <button
            type="button"
            className="min-w-0 flex-1 text-left"
            onClick={() => onOpen(item.record.bookId)}
          >
            {book.series ? <p className="mb-0.5 truncate text-xs text-primary">{book.series}</p> : null}
            <h3 className="mb-0.5 line-clamp-2 text-base font-bold leading-snug transition-colors hover:text-primary">
              {book.title}
            </h3>
            {author ? <p className="mb-2 text-sm text-base-content/60">{author}</p> : null}
            {book.genres?.length ? (
              <div className="mb-2 flex flex-wrap gap-x-3 gap-y-0.5">
                {book.genres.slice(0, 4).map((genre) => (
                  <span key={genre} className="text-sm text-primary">{genre}</span>
                ))}
              </div>
            ) : null}
            <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-base-content/50">
              {book.year != null ? <span>{book.year}</span> : null}
              {book.pages != null ? <span className="flex items-center gap-1"><MdMenuBook size={13} />{book.pages} стр.</span> : null}
              {book.language ? <span className="uppercase">{book.language}</span> : null}
              <span className="flex items-center gap-1"><MdFileDownload size={13} />{savedAt}</span>
              <span>{formatOfflineSize(item.record.sizeBytes)}</span>
            </div>
            {progress ? <p className="text-xs text-base-content/50">{progress}% прочитано</p> : null}
          </button>

          <button
            className="btn btn-ghost btn-square btn-sm shrink-0 text-base-content/30 hover:bg-error/10 hover:text-error"
            disabled={removing}
            onClick={() => onRemove(item.record.bookId)}
            title="Удалить локальную копию"
            aria-label="Удалить локальную копию"
          >
            {removing ? <span className="loading loading-spinner loading-xs" /> : <MdDelete size={18} />}
          </button>
        </div>
      </article>
    );
  }

  const primaryGenre = book.genres?.[0];

  return (
    <article className="card group border border-base-200 bg-base-100 shadow-sm transition-all hover:bg-base-200/50 hover:shadow-md">
      <button type="button" className="text-left" onClick={() => onOpen(item.record.bookId)}>
        <figure className="relative aspect-[2/3] overflow-hidden">
          <OfflineCover item={item} className="h-full w-full" />
          <div className="absolute left-1.5 top-1.5 z-10">
            <span className={`badge ${formatColors[format] ?? 'badge-ghost'} badge-xs`}>
              {format.toLowerCase()}
            </span>
          </div>
          <div className="absolute bottom-1.5 left-1.5 z-10 rounded-full bg-success p-1 text-success-content shadow-lg">
            <MdFileDownload size={18} />
          </div>
          {progress ? (
            <div className="absolute bottom-0 left-0 right-0 z-10 h-1.5 bg-black/40">
              <div className="h-full bg-success" style={{ width: `${progress}%` }} />
            </div>
          ) : null}
          {isCompleted ? <div className="absolute bottom-0 left-0 right-0 z-10 h-1.5 bg-primary/80" /> : null}
        </figure>

        <div className="card-body space-y-1 p-2.5">
          <h3 className="line-clamp-2 text-sm font-semibold leading-tight transition-colors group-hover:text-primary" title={book.title}>
            {book.title}
          </h3>
          {author ? <p className="line-clamp-1 text-xs text-base-content/60" title={author}>{author}</p> : null}
          <div className="flex items-center justify-between gap-1">
            <div className="flex min-w-0 items-center gap-1.5">
              {book.year != null ? <span className="shrink-0 text-[10px] text-base-content/50">{book.year}</span> : null}
              {primaryGenre ? (
                <span className="truncate rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
                  {primaryGenre}
                </span>
              ) : null}
            </div>
            {book.rating != null ? (
              <span className="flex shrink-0 items-center gap-0.5 text-[10px] text-warning">
                <MdStar size={10} />
                {formatBookRating(book.rating)}
              </span>
            ) : null}
          </div>
          <p className="text-[10px] text-base-content/40">
            {formatOfflineSize(item.record.sizeBytes)} · {savedAt}
          </p>
        </div>
      </button>

      <div className="absolute right-1.5 top-1.5 z-20 opacity-0 transition-opacity group-hover:opacity-100">
        <button
          className="btn btn-error btn-xs btn-square"
          disabled={removing}
          onClick={() => onRemove(item.record.bookId)}
          title="Удалить локальную копию"
          aria-label="Удалить локальную копию"
        >
          {removing ? <span className="loading loading-spinner loading-xs" /> : <MdDelete size={14} />}
        </button>
      </div>
    </article>
  );
}

export default memo(OfflineBookCard, (prev, next) =>
  prev.item.record.bookId === next.item.record.bookId &&
  prev.item.record.updatedAt === next.item.record.updatedAt &&
  prev.item.progress?.updatedAt === next.item.progress?.updatedAt &&
  prev.viewMode === next.viewMode &&
  prev.removing === next.removing
);
