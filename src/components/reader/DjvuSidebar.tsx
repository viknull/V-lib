'use client';

import React, { useRef, useState, useEffect, memo } from 'react';
import { MdClose } from 'react-icons/md';
import RawImage from '@/components/RawImage';

// ─── Типы ────────────────────────────────────────────────────────────────────

export interface DjvuBookmark {
  description: string;
  url: string;
  children?: DjvuBookmark[];
}

interface DjvuSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  tab: 'pages' | 'outline';
  onTabChange: (tab: 'pages' | 'outline') => void;
  fetchPage: (pageNum: number) => Promise<{ url: string; width: number; height: number; dpi: number } | null>;
  getFromCache: (pageNum: number) => { url: string; width: number; height: number; dpi: number } | undefined;
  getActivePage: () => number;
  totalPages: number;
  currentPage: number;
  outline: DjvuBookmark[];
  onPageSelect: (page: number) => void;
  onOutlineSelect: (url: string) => void;
}

// ─── Thumbnail ────────────────────────────────────────────────────────────────

const THUMB_WIDTH = 120;

const DjvuThumbnail = memo(function DjvuThumbnail({
  fetchPage, getFromCache, pageNum, isActive, onClick,
}: {
  fetchPage: (pageNum: number) => Promise<{ url: string; width: number; height: number } | null>;
  getFromCache: (pageNum: number) => { url: string; width: number; height: number } | undefined;
  pageNum: number;
  isActive: boolean;
  onClick: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [imgUrl, setImgUrl] = useState<string | null>(() => getFromCache(pageNum)?.url ?? null);
  const [height, setHeight] = useState(() => {
    const cached = getFromCache(pageNum);
    return cached ? Math.round(cached.height * (THUMB_WIDTH / cached.width)) : 160;
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    if (getFromCache(pageNum)) return;

    let mounted = true;
    const observer = new IntersectionObserver(
      async (entries) => {
        if (!entries[0].isIntersecting) return;
        observer.disconnect();
        try {
          const entry = await fetchPage(pageNum);
          if (!mounted || !entry) return;
          const scale = THUMB_WIDTH / entry.width;
          setHeight(Math.round(entry.height * scale));
          setImgUrl(entry.url);
        } catch {
          // thumbnail stays as placeholder
        }
      },
      { threshold: 0.05 },
    );
    observer.observe(el);
    return () => {
      mounted = false;
      observer.disconnect();
    };
  }, [fetchPage, getFromCache, pageNum]);

  return (
    <div
      ref={containerRef}
      onClick={onClick}
      className={`flex flex-col items-center gap-1 p-1.5 rounded cursor-pointer select-none
        hover:bg-base-200 transition-colors
        ${isActive ? 'ring-2 ring-primary bg-primary/10' : ''}`}
    >
      <div
        className="bg-white shadow-sm overflow-hidden rounded-sm"
        style={{ width: THUMB_WIDTH, height, minHeight: 60 }}
      >
        {imgUrl ? (
          <RawImage
            src={imgUrl}
            alt={`Page ${pageNum}`}
            className="block w-full h-full"
            style={{ imageRendering: 'auto' }}
          />
        ) : (
          <div className="w-full h-full bg-base-200 animate-pulse" />
        )}
      </div>
      <span className={`text-xs ${isActive ? 'text-primary font-semibold' : 'text-base-content/60'}`}>
        {pageNum}
      </span>
    </div>
  );
});

// ─── Outline tree ─────────────────────────────────────────────────────────────

function OutlineTree({
  items,
  onSelect,
  level = 0,
}: {
  items: DjvuBookmark[];
  onSelect: (url: string) => void;
  level?: number;
}) {
  if (!items.length) return null;
  return (
    <ul>
      {items.map((item, i) => (
        <li key={i}>
          <button
            className="w-full text-left py-1 pr-2 text-sm rounded hover:bg-base-200 truncate"
            style={{ paddingLeft: `${8 + level * 14}px` }}
            onClick={() => onSelect(item.url)}
            title={item.description}
          >
            {item.description || `Раздел ${i + 1}`}
          </button>
          {item.children && item.children.length > 0 && (
            <OutlineTree items={item.children} onSelect={onSelect} level={level + 1} />
          )}
        </li>
      ))}
    </ul>
  );
}

// ─── Sidebar ─────────────────────────────────────────────────────────────────

export default function DjvuSidebar({
  isOpen, onClose, tab, onTabChange,
  fetchPage, getFromCache,
  totalPages, currentPage,
  outline, onPageSelect, onOutlineSelect,
}: DjvuSidebarProps) {
  const pagesRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen || tab !== 'pages' || !pagesRef.current) return;
    const active = pagesRef.current.querySelector('[data-active="true"]');
    active?.scrollIntoView({ block: 'nearest' });
  }, [currentPage, isOpen, tab]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-40 flex">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />

      {/* Panel */}
      <div className="relative z-10 flex w-72 flex-col bg-base-100 shadow-xl h-full">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-base-200 px-3 py-2 flex-shrink-0">
          <div className="flex gap-1">
            <button
              className={`btn btn-sm ${tab === 'pages' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => onTabChange('pages')}
            >
              Страницы
            </button>
            <button
              className={`btn btn-sm ${tab === 'outline' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => onTabChange('outline')}
            >
              Структура
            </button>
          </div>
          <button className="btn btn-ghost btn-sm btn-square ml-auto" onClick={onClose}>
            <MdClose size={18} />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto">
          {/* Pages */}
          <div
            ref={pagesRef}
            className={`grid grid-cols-2 gap-1 p-2 ${tab === 'pages' ? '' : 'hidden'}`}
          >
            {Array.from({ length: totalPages }, (_, i) => i + 1).map((n) => (
              <div key={n} data-active={n === currentPage ? 'true' : 'false'}>
                <DjvuThumbnail
                  fetchPage={fetchPage}
                  getFromCache={getFromCache}
                  pageNum={n}
                  isActive={n === currentPage}
                  onClick={() => { onPageSelect(n); onClose(); }}
                />
              </div>
            ))}
          </div>

          {/* Outline */}
          {tab === 'outline' && (
            <div className="p-2">
              {outline.length > 0 ? (
                <OutlineTree items={outline} onSelect={onOutlineSelect} />
              ) : (
                <p className="text-sm text-base-content/50 p-4 text-center">
                  Структура документа отсутствует
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
