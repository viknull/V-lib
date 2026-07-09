'use client';

import { useEffect, useRef, useState } from 'react';
import { MdBookmark, MdBookmarkBorder, MdMenuBook, MdCheckCircle, MdSchedule, MdClose, MdCloudDone, MdErrorOutline, MdSync } from 'react-icons/md';
import { ReadingListStatus, READING_LIST_STATUS_LABELS } from '@/types';
import { useReadingListStore } from '@/store/readingListStore';

const STATUS_ICONS: Record<ReadingListStatus, React.ReactNode> = {
  reading: <MdMenuBook size={16} />,
  want_to_read: <MdSchedule size={16} />,
  read: <MdCheckCircle size={16} />,
  not_interested: <MdClose size={16} />,
};

const STATUS_COLORS: Record<ReadingListStatus, string> = {
  reading: 'text-success',
  want_to_read: 'text-info',
  read: 'text-primary',
  not_interested: 'text-base-content/40',
};

const STATUSES: ReadingListStatus[] = ['reading', 'want_to_read', 'read', 'not_interested'];

interface BookmarkButtonProps {
  bookId: number;
  size?: 'sm' | 'md';
  className?: string;
  fullWidth?: boolean;
}

export default function BookmarkButton({ bookId, size = 'md', className = '', fullWidth = false }: BookmarkButtonProps) {
  const { ensureLoaded, getStatus, getOfflineStatus, refreshOfflineStatus, setStatus, removeStatus } = useReadingListStore();
  const status = getStatus(bookId);
  const offlineStatus = getOfflineStatus(bookId);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ensureLoaded();
    refreshOfflineStatus(bookId);
  }, [bookId, ensureLoaded, refreshOfflineStatus]);

  // Закрывать дропдаун по клику снаружи
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const handleSelect = async (s: ReadingListStatus) => {
    setOpen(false);
    await setStatus(bookId, s);
  };

  const handleRemove = async () => {
    setOpen(false);
    await removeStatus(bookId);
  };

  const iconSize = size === 'sm' ? 18 : 22;

  return (
    <div ref={ref} className={`relative ${fullWidth ? 'w-full' : 'inline-block'} ${className}`}>
      <button
        className={`btn btn-ghost ${size === 'sm' ? 'btn-xs' : 'btn-sm'} gap-1 ${fullWidth ? 'w-full justify-start' : ''} ${status ? STATUS_COLORS[status] : 'text-base-content/50 hover:text-base-content'}`}
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
        title={status ? `Закладка: ${READING_LIST_STATUS_LABELS[status]}` : 'Добавить в закладки'}
      >
        {status
          ? <MdBookmark size={iconSize} className={STATUS_COLORS[status]} />
          : <MdBookmarkBorder size={iconSize} />
        }
        {size === 'md' && (
          <span className="text-sm">
            {status ? READING_LIST_STATUS_LABELS[status] : 'Закладка'}
          </span>
        )}
        {status && status !== 'not_interested' && offlineStatus === 'saving' && (
          <MdSync size={14} className="animate-spin text-info" aria-label="Сохраняется офлайн" />
        )}
        {status && status !== 'not_interested' && offlineStatus === 'saved' && (
          <MdCloudDone size={14} className="text-success" aria-label="Доступно офлайн" />
        )}
        {status && status !== 'not_interested' && offlineStatus === 'error' && (
          <MdErrorOutline size={14} className="text-error" aria-label="Не удалось сохранить офлайн" />
        )}
      </button>

      {open && (
        <div
          className="absolute left-0 top-full mt-1 z-50 bg-base-100 shadow-lg rounded-box border border-base-200 py-1 min-w-[180px]"
          onClick={(e) => e.stopPropagation()}
        >
          {STATUSES.map((s) => (
            <button
              key={s}
              className={`flex items-center gap-2 w-full px-3 py-2 text-sm hover:bg-base-200 transition-colors ${status === s ? 'font-semibold ' + STATUS_COLORS[s] : ''}`}
              onClick={() => handleSelect(s)}
            >
              <span className={STATUS_COLORS[s]}>{STATUS_ICONS[s]}</span>
              {READING_LIST_STATUS_LABELS[s]}
              {status === s && <span className="ml-auto text-xs opacity-60">✓</span>}
            </button>
          ))}
          {status && (
            <>
              <div className="my-1 border-t border-base-200" />
              <button
                className="flex items-center gap-2 w-full px-3 py-2 text-sm text-error hover:bg-error/10 transition-colors"
                onClick={handleRemove}
              >
                <MdBookmarkBorder size={16} />
                Удалить из закладок
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
