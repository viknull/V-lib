'use client';

import React, { useRef, useState, useEffect, useCallback, memo } from 'react';
import { MdClose } from 'react-icons/md';

// ─── Типы ────────────────────────────────────────────────────────────────────

export interface PdfOutlineItem {
  title: string;
  dest: any;
  url?: string | null;
  items: PdfOutlineItem[];
  bold?: boolean;
  italic?: boolean;
}

interface PdfSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  tab: 'pages' | 'outline';
  onTabChange: (tab: 'pages' | 'outline') => void;
  pdfDoc: any | null;          // PDFDocumentProxy
  totalPages: number;
  currentPage: number;
  outline: PdfOutlineItem[];
  onPageSelect: (page: number) => void;
  onOutlineSelect: (dest: any) => void;
}

// ─── Thumbnail ────────────────────────────────────────────────────────────────

const THUMB_WIDTH = 120;

const PdfThumbnail = memo(function PdfThumbnail({
  pdfDoc, pageNum, isActive, onClick,
}: {
  pdfDoc: any;
  pageNum: number;
  isActive: boolean;
  onClick: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rendered, setRendered] = useState(false);
  const [height, setHeight] = useState(160);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || rendered) return;

    const observer = new IntersectionObserver(
      async (entries) => {
        if (!entries[0].isIntersecting) return;
        observer.disconnect();
        try {
          const page = await pdfDoc.getPage(pageNum);
          const vp = page.getViewport({ scale: 1 });
          const scale = THUMB_WIDTH / vp.width;
          const scaled = page.getViewport({ scale });
          const canvas = canvasRef.current;
          if (!canvas) return;
          canvas.width = scaled.width;
          canvas.height = scaled.height;
          setHeight(scaled.height);
          await page.render({
            canvasContext: canvas.getContext('2d')!,
            viewport: scaled,
          }).promise;
          setRendered(true);
        } catch {
          // ignore render errors for individual pages
        }
      },
      { threshold: 0.05 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [pdfDoc, pageNum, rendered]);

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
        <canvas ref={canvasRef} className="block" style={{ width: '100%' }} />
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
  items: PdfOutlineItem[];
  onSelect: (dest: any) => void;
  level?: number;
}) {
  if (!items.length) return null;
  return (
    <ul>
      {items.map((item, i) => (
        <li key={i}>
          <button
            className={`w-full text-left py-1 pr-2 text-sm rounded hover:bg-base-200 truncate
              ${item.bold ? 'font-semibold' : ''}
              ${item.italic ? 'italic' : ''}`}
            style={{ paddingLeft: `${8 + level * 14}px` }}
            onClick={() => onSelect(item.dest ?? item.url)}
            title={item.title}
          >
            {item.title || `Раздел ${i + 1}`}
          </button>
          {item.items?.length > 0 && (
            <OutlineTree items={item.items} onSelect={onSelect} level={level + 1} />
          )}
        </li>
      ))}
    </ul>
  );
}

// ─── Sidebar ─────────────────────────────────────────────────────────────────

export default function PdfSidebar({
  isOpen, onClose, tab, onTabChange,
  pdfDoc, totalPages, currentPage,
  outline, onPageSelect, onOutlineSelect,
}: PdfSidebarProps) {
  const pagesRef = useRef<HTMLDivElement>(null);

  // Scroll active thumbnail into view when page changes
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
            {pdfDoc && Array.from({ length: totalPages }, (_, i) => i + 1).map((n) => (
              <div key={n} data-active={n === currentPage ? 'true' : 'false'}>
                <PdfThumbnail
                  pdfDoc={pdfDoc}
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
