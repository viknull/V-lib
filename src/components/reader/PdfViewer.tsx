'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { Book } from '@/types';
import { useProgressTracker } from '@/components/ProgressTracker';
import { useReaderSettings } from '@/hooks/useReaderSettings';
import SettingsDialog from '@/components/reader/SettingsDialog';
import PdfSidebar, { PdfOutlineItem } from '@/components/reader/PdfSidebar';
import {
  MdHome, MdList, MdSettings,
  MdArrowBack, MdArrowForward,
  MdAdd, MdRemove,
  MdCropPortrait, MdMenuBook, MdOutlineBook,
} from 'react-icons/md';
function IconScrollVertical({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" xmlns="http://www.w3.org/2000/svg">
      {/* Верхняя страница — без верхней и нижней грани */}
      <line x1="4" y1="2" x2="4" y2="9" />
      <line x1="16" y1="2" x2="16" y2="9" />
      {/* Разрыв между страницами */}
      <line x1="4" y1="9" x2="16" y2="9" />
      <line x1="4" y1="11" x2="16" y2="11" />
      {/* Нижняя страница — без верхней и нижней грани */}
      <line x1="4" y1="11" x2="4" y2="18" />
      <line x1="16" y1="11" x2="16" y2="18" />
    </svg>
  );
}

// ─── Типы ────────────────────────────────────────────────────────────────────

interface PdfViewerProps {
  book: Book;
  onProgress?: (progress: { cfi: string; fraction: number; sectionId: number }) => void;
  onLoad?: () => void;
}

// ─── Вспомогательные функции ─────────────────────────────────────────────────

let pdfViewerCssLoaded = false;
function ensurePdfViewerCss() {
  if (pdfViewerCssLoaded || typeof document === 'undefined') return;
  if (!document.getElementById('pdfjs-viewer-css')) {
    const link = document.createElement('link');
    link.id = 'pdfjs-viewer-css';
    link.rel = 'stylesheet';
    link.href = '/api/pdfjs/viewer-css';
    document.head.appendChild(link);
  }
  // В режиме одной страницы (scrollPageMode) убираем нижний отступ между страницами.
  // Без этого pdf_viewer.css добавляет margin-bottom: 9px к каждой .page, что
  // вызывает ложный скролл при масштабе page-fit (страница + 9px > viewport).
  // overflow: auto при этом остаётся — чтобы при ручном увеличении скролл работал.
  if (!document.getElementById('pdfjs-pagemode-fix')) {
    const style = document.createElement('style');
    style.id = 'pdfjs-pagemode-fix';
    style.textContent = '.pdfViewer.scrollPageMode .page { margin-bottom: 0 !important; }';
    document.head.appendChild(style);
  }
  // Tailwind preflight ставит box-sizing: border-box на все элементы, но pdf.js
  // рассчитывает размеры страниц и слоёв в content-box модели. При border-box
  // border страницы (9px solid transparent) включается в объявленную ширину,
  // из-за чего textLayer оказывается шире canvas и слой выделения не совпадает с текстом.
  if (!document.getElementById('pdfjs-boxsizing-fix')) {
    const style = document.createElement('style');
    style.id = 'pdfjs-boxsizing-fix';
    style.textContent = '.pdfViewer .page, .pdfViewer .canvasWrapper, .pdfViewer .textLayer, .pdfViewer .annotationLayer, .pdfViewer .annotationEditorLayer { box-sizing: content-box !important; }';
    document.head.appendChild(style);
  }
  pdfViewerCssLoaded = true;
}

function pageFromCfi(cfi?: string | null): number | null {
  if (!cfi?.startsWith('pdf:')) return null;
  const n = parseInt(cfi.slice(4), 10);
  return isNaN(n) ? null : n;
}

const ZOOM_PRESETS = [
  { label: 'По ширине', value: 'page-width' },
  { label: 'Вся страница', value: 'page-fit' },
  { label: 'Авто', value: 'auto' },
  { label: '50%', value: '0.5' },
  { label: '75%', value: '0.75' },
  { label: '100%', value: '1' },
  { label: '125%', value: '1.25' },
  { label: '150%', value: '1.5' },
  { label: '200%', value: '2' },
];


const scrollModeToNum: Record<string, number> = {
  vertical: 0, horizontal: 1, wrapped: 2, page: 3,
};
const spreadModeToNum: Record<string, number> = {
  none: 0, odd: 1, even: 2,
};

// ─── Компонент ───────────────────────────────────────────────────────────────

export default function PdfViewer({ book, onProgress, onLoad }: PdfViewerProps) {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerDivRef = useRef<HTMLDivElement>(null);
  const pdfViewerRef = useRef<any>(null);
  const pdfDocRef = useRef<any>(null);
  const eventBusRef = useRef<any>(null);
  const linkServiceRef = useRef<any>(null);
  const settingsViewRef = useRef<any>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [totalPages, setTotalPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [fraction, setFraction] = useState(0);
  const [currentScale, setCurrentScale] = useState(1);
  const [scaleLabel, setScaleLabel] = useState('');
  // Актуальный preset масштаба от самого pdf.js (обновляется через scalechanging).
  // Нужен для определения overflow: viewSettings.pdfZoom устаревает после нажатия +/−.
  const [activePreset, setActivePreset] = useState<string>('page-width');

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<'pages' | 'outline'>('pages');
  const [outlineTree, setOutlineTree] = useState<PdfOutlineItem[]>([]);

  const { viewSettings, updateSetting, isSettingsDialogOpen, openSettingsDialog, closeSettingsDialog } =
    useReaderSettings(undefined, settingsViewRef);

  const { progress: savedProgress, loading: progressLoading } = useProgressTracker(book.id!);
  const savedProgressRef = useRef<typeof savedProgress>(null);
  const progressLoadedRef = useRef(false);
  useEffect(() => {
    savedProgressRef.current = savedProgress;
    if (!progressLoading) progressLoadedRef.current = true;
  }, [savedProgress, progressLoading]);

  // ─── Применение настроек ───────────────────────────────────────────────────

  const applyPdfSettings = useCallback((pdfViewer: any, s: typeof viewSettings) => {
    if (!pdfViewer) return;

    const newScrollMode = scrollModeToNum[s.pdfScrollMode ?? 'vertical'] ?? 0;
    if (pdfViewer.scrollMode !== newScrollMode) pdfViewer.scrollMode = newScrollMode;

    const newSpreadMode = spreadModeToNum[s.pdfSpreadMode ?? 'none'] ?? 0;
    if (pdfViewer.spreadMode !== newSpreadMode) pdfViewer.spreadMode = newSpreadMode;

    const zoom = s.pdfZoom ?? 'page-width';
    const zoomValue = typeof zoom === 'number' && isFinite(zoom)
      ? String(zoom)
      : (['page-fit', 'page-width', 'auto'].includes(zoom as string) ? zoom as string : 'page-width');
    if (pdfViewer.currentScaleValue !== zoomValue) pdfViewer.currentScaleValue = zoomValue;

    const validRotations = [0, 90, 180, 270];
    const rotation = validRotations.includes(s.pdfRotation) ? s.pdfRotation : 0;
    if (pdfViewer.pagesRotation !== rotation) pdfViewer.pagesRotation = rotation;

    if (containerRef.current) {
      const b = s.pdfBrightness ?? 1;
      const c = s.pdfContrast ?? 1;
      const parts: string[] = [];
      if (b !== 1) parts.push(`brightness(${b})`);
      if (c !== 1) parts.push(`contrast(${c})`);
      containerRef.current.style.filter = parts.join(' ');
    }

    // После применения настроек — пересчитать layout
    requestAnimationFrame(() => pdfViewer.update?.());
  }, []);

  // ─── Инициализация ─────────────────────────────────────────────────────────

  useEffect(() => {
    let mounted = true;

    const init = async () => {
      if (!containerRef.current || !viewerDivRef.current) return;
      try {
        ensurePdfViewerCss();

        await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ '/api/pdfjs/core' as any);
        if (!mounted) return;
        await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ '/api/pdfjs/viewer' as any);
        if (!mounted) return;

        const pdfjsLib = (globalThis as any).pdfjsLib;
        const pdfjsViewer = (globalThis as any).pdfjsViewer;
        if (!pdfjsLib || !pdfjsViewer) throw new Error('pdf.js не загружен');

        pdfjsLib.GlobalWorkerOptions.workerSrc = '/api/pdfjs/worker-v5';

        const eventBus = new pdfjsViewer.EventBus();
        eventBusRef.current = eventBus;

        const linkService = new pdfjsViewer.PDFLinkService({ eventBus });
        linkServiceRef.current = linkService;

        const findController = new pdfjsViewer.PDFFindController({ linkService, eventBus });

        const pdfViewer = new pdfjsViewer.PDFViewer({
          container: containerRef.current,
          viewer: viewerDivRef.current,
          eventBus,
          linkService,
          findController,
          removePageBorders: false,
          textLayerMode: 2,
          annotationMode: 2,
          enableHWA: true,
          supportsPinchToZoom: true,
        });
        pdfViewerRef.current = pdfViewer;
        settingsViewRef.current = pdfViewer;
        linkService.setViewer(pdfViewer);

        // ── События ──────────────────────────────────────────────────────────
        eventBus.on('pagechanging', ({ pageNumber }: { pageNumber: number }) => {
          if (!mounted) return;
          setCurrentPage(pageNumber);
          const total = pdfViewer.pagesCount || 1;
          const f = pageNumber / total;
          setFraction(f);
          onProgress?.({ cfi: `pdf:${pageNumber}`, fraction: f, sectionId: pageNumber - 1 });
        });

        eventBus.on('pagesloaded', () => {
          if (!mounted) return;
          setTotalPages(pdfViewer.pagesCount);
        });

        eventBus.on('scalechanging', ({ scale, presetValue }: { scale: number; presetValue?: string }) => {
          if (!mounted) return;
          setCurrentScale(scale);
          setActivePreset(presetValue ?? String(scale));
          if (presetValue === 'page-width') setScaleLabel('По ш.');
          else if (presetValue === 'page-fit') setScaleLabel('Страница');
          else if (presetValue === 'auto') setScaleLabel('Авто');
          else setScaleLabel(`${Math.round(scale * 100)}%`);
        });

        // ── Ждём прогресс ────────────────────────────────────────────────────
        if (!progressLoadedRef.current) {
          await new Promise<void>((resolve) => {
            const deadline = Date.now() + 3000;
            const poll = () => {
              if (progressLoadedRef.current || !mounted || Date.now() >= deadline) resolve();
              else setTimeout(poll, 30);
            };
            poll();
          });
        }
        if (!mounted) return;

        // ── Загружаем файл ───────────────────────────────────────────────────
        const resp = await fetch(`/api/books/${book.id}/file`);
        if (!resp.ok) throw new Error('Не удалось загрузить файл');
        if (!mounted) return;

        const arrayBuffer = await resp.arrayBuffer();
        if (!mounted) return;

        const pdf = await pdfjsLib.getDocument({
          data: arrayBuffer,
          cMapUrl: '/pdfjs/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: '/pdfjs/standard_fonts/',
          isEvalSupported: false,
        }).promise;
        if (!mounted) return;

        pdfDocRef.current = pdf;
        pdfViewer.setDocument(pdf);
        linkService.setDocument(pdf);

        await pdfViewer.firstPagePromise;
        if (!mounted) return;

        applyPdfSettings(pdfViewer, viewSettings);

        // ── Восстанавливаем позицию ──────────────────────────────────────────
        const prog = savedProgressRef.current;
        let startPage = 1;
        if (prog) {
          const fromCfi = pageFromCfi(prog.locationCfi ?? prog.cfi);
          if (fromCfi) startPage = fromCfi;
          else if (prog.sectionIndex != null) startPage = prog.sectionIndex + 1;
          else if (prog.fraction) startPage = Math.max(1, Math.round(prog.fraction * pdf.numPages));
        }
        if (startPage > 1) {
          pdfViewer.currentPageNumber = startPage;
          if (prog?.scrollPosition && (viewSettings.pdfScrollMode ?? 'vertical') !== 'page') {
            requestAnimationFrame(() => {
              if (containerRef.current) containerRef.current.scrollTop = prog.scrollPosition!;
            });
          }
        }

        setCurrentPage(pdfViewer.currentPageNumber);
        setTotalPages(pdf.numPages);
        setFraction(pdfViewer.currentPageNumber / pdf.numPages);
        setCurrentScale(pdfViewer.currentScale);
        setScaleLabel(`${Math.round(pdfViewer.currentScale * 100)}%`);

        // ── Загружаем outline ────────────────────────────────────────────────
        loadOutline(pdf);

        setLoading(false);
        onLoad?.();
      } catch (err) {
        if (!mounted) return;
        console.error('[PdfViewer] init:', err);
        setError(err instanceof Error ? err.message : 'Ошибка инициализации PDF viewer');
        setLoading(false);
      }
    };

    init();
    return () => {
      mounted = false;
      pdfViewerRef.current?.cleanup?.();
      pdfDocRef.current?.destroy?.();
      pdfViewerRef.current = null;
      pdfDocRef.current = null;
      eventBusRef.current = null;
      linkServiceRef.current = null;
    };
  }, [book.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ─── Реактивное применение настроек ───────────────────────────────────────

  useEffect(() => {
    if (!pdfViewerRef.current || loading) return;
    applyPdfSettings(pdfViewerRef.current, viewSettings);
  }, [
    viewSettings.pdfZoom, viewSettings.pdfRotation,
    viewSettings.pdfBrightness, viewSettings.pdfContrast,
    viewSettings.pdfScrollMode, viewSettings.pdfSpreadMode,
    loading, applyPdfSettings,
  ]);

  // ─── Загрузка outline ──────────────────────────────────────────────────────

  const loadOutline = useCallback(async (pdf: any) => {
    try {
      const outline = await pdf.getOutline();
      setOutlineTree(outline ?? []);
    } catch {
      setOutlineTree([]);
    }
  }, []);

  // ─── Навигация ─────────────────────────────────────────────────────────────

  const handlePrev = useCallback(() => pdfViewerRef.current?.previousPage(), []);
  const handleNext = useCallback(() => pdfViewerRef.current?.nextPage(), []);

  const handlePageSelect = useCallback((page: number) => {
    if (pdfViewerRef.current) pdfViewerRef.current.currentPageNumber = page;
  }, []);

  const handleOutlineSelect = useCallback((dest: any) => {
    if (!linkServiceRef.current || dest == null) return;
    if (typeof dest === 'string') {
      linkServiceRef.current.goToDestination(dest);
    } else if (Array.isArray(dest)) {
      linkServiceRef.current.goToDestination(dest);
    } else if (typeof dest === 'string' && dest.startsWith('http')) {
      window.open(dest, '_blank');
    }
    setSidebarOpen(false);
  }, []);

  // ─── Зум ──────────────────────────────────────────────────────────────────

  const handleZoomIn = useCallback(() => {
    const v = pdfViewerRef.current;
    if (!v) return;
    const next = Math.round((v.currentScale + 0.05) * 100) / 100;
    v.currentScaleValue = String(next);
    updateSetting('pdfZoom', next);
  }, [updateSetting]);

  const handleZoomOut = useCallback(() => {
    const v = pdfViewerRef.current;
    if (!v) return;
    const next = Math.round((v.currentScale - 0.05) * 100) / 100;
    if (next >= 0.1) {
      v.currentScaleValue = String(next);
      updateSetting('pdfZoom', next);
    }
  }, [updateSetting]);

  const handleZoomPreset = useCallback((value: string) => {
    const v = pdfViewerRef.current;
    if (!v) return;
    v.currentScaleValue = value;
    updateSetting('pdfZoom', value as any);
  }, [updateSetting]);

  // ─── Смена режима скролла ─────────────────────────────────────────────────

  const handleScrollMode = useCallback((mode: string) => {
    updateSetting('pdfScrollMode', mode as any);
    // После смены overflow нужно пересчитать layout
    requestAnimationFrame(() => pdfViewerRef.current?.update());
  }, [updateSetting]);

  const handleSpreadToggle = useCallback(() => {
    const cur = viewSettings.pdfSpreadMode ?? 'none';
    updateSetting('pdfSpreadMode', cur === 'none' ? 'odd' : 'none');
  }, [viewSettings.pdfSpreadMode, updateSetting]);

  // ─── Клавиатура ───────────────────────────────────────────────────────────

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (sidebarOpen || isSettingsDialogOpen) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowLeft')  handlePrev();
      if (e.key === 'ArrowRight') handleNext();
      if (e.key === '+' || e.key === '=') handleZoomIn();
      if (e.key === '-') handleZoomOut();
      if (e.key === '*') handleZoomPreset('page-fit');
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [handlePrev, handleNext, handleZoomIn, handleZoomOut, handleZoomPreset, sidebarOpen, isSettingsDialogOpen]);

  // ─── Параметры layout ─────────────────────────────────────────────────────

  const topOffset    = viewSettings.showHeader       ? '3.5rem'  : '0';
  const bottomOffset = viewSettings.showProgressInfo ? '0.25rem' : '0';
  const activeScroll = viewSettings.pdfScrollMode ?? 'vertical';
  const isSpread     = (viewSettings.pdfSpreadMode ?? 'none') !== 'none';
  // activePreset — реальный текущий масштаб от pdf.js (обновляется через scalechanging).
  // viewSettings.pdfZoom устаревает после нажатия +/−, поэтому для overflow используем activePreset.
  // page-fit + постраничный: overflow: hidden — убирает все лишние пиксели от pdf_viewer.css.
  // Все остальные случаи: overflow: auto — скролл работает при ручном увеличении.
  const containerOverflow = (activeScroll === 'page' && activePreset === 'page-fit') ? 'hidden' : 'auto';

  return (
    <div className="relative w-full h-full">

      {/* ── Header ─────────────────────────────────────────────────────────── */}
      {viewSettings.showHeader && (
        <div className="absolute top-0 left-0 right-0 h-14 bg-base-100 shadow-md z-30 flex items-center px-2 gap-1">

          {/* Назад */}
          <button className="btn btn-ghost btn-square flex-shrink-0" onClick={() => router.back()} title="Назад">
            <MdHome size={22} />
          </button>

          {/* TOC / Sidebar */}
          <button
            className="btn btn-ghost btn-square flex-shrink-0"
            onClick={() => setSidebarOpen(true)}
            title="Содержание / Страницы"
          >
            <MdList size={24} />
          </button>

          {/* Заголовок + страница */}
          <div className="min-w-0 flex-1 px-1 hidden sm:block">
            <p className="text-xs text-base-content/50 truncate leading-none">{book.title}</p>
            {totalPages > 0 && (
              <p className="text-sm font-medium leading-none mt-0.5">
                {currentPage} / {totalPages}
              </p>
            )}
          </div>

          {/* ── Зум ──────────────────────────────────────────────────────── */}
          <div className="flex items-center gap-0.5 flex-shrink-0">
            <button className="btn btn-ghost btn-xs btn-square" onClick={handleZoomOut} title="Уменьшить">
              <MdRemove size={16} />
            </button>

            {/* Выпадающее меню масштаба */}
            <div className="dropdown dropdown-bottom">
              <button
                tabIndex={0}
                className="btn btn-ghost btn-xs px-1.5 min-w-[3.5rem] text-xs font-mono"
                title="Масштаб"
              >
                {scaleLabel || `${Math.round(currentScale * 100)}%`}
              </button>
              <ul
                tabIndex={0}
                className="dropdown-content z-50 menu menu-xs bg-base-100 shadow-lg rounded-box w-40 p-1"
              >
                {ZOOM_PRESETS.map((p) => (
                  <li key={p.value}>
                    <button onClick={() => handleZoomPreset(p.value)}>{p.label}</button>
                  </li>
                ))}
              </ul>
            </div>

            <button className="btn btn-ghost btn-xs btn-square" onClick={handleZoomIn} title="Увеличить">
              <MdAdd size={16} />
            </button>
          </div>

          {/* ── Режим скролла ────────────────────────────────────────────── */}
          <div className="flex items-center gap-0.5 flex-shrink-0">
            <button
              className="btn btn-ghost btn-square"
              onClick={() => handleScrollMode(activeScroll === 'vertical' ? 'page' : 'vertical')}
              title={activeScroll === 'vertical' ? 'Постраничный' : 'Вертикальный скролл'}
            >
              {activeScroll === 'vertical'
                ? <MdCropPortrait size={20} />
                : <IconScrollVertical size={20} />}
            </button>

            {/* Разворот */}
            <button
              className="btn btn-ghost btn-square"
              onClick={handleSpreadToggle}
              title={isSpread ? 'Убрать разворот' : 'Разворот страниц'}
            >
              {isSpread ? <MdOutlineBook size={20} /> : <MdMenuBook size={20} />}
            </button>
          </div>

          {/* Настройки / Пред / След */}
          <div className="flex items-center gap-0.5 flex-shrink-0">
            <button className="btn btn-ghost btn-square" onClick={() => openSettingsDialog('')} title="Настройки">
              <MdSettings size={20} />
            </button>
            <button className="btn btn-ghost btn-square" onClick={handlePrev} title="Назад">
              <MdArrowBack size={20} />
            </button>
            <button className="btn btn-ghost btn-square" onClick={handleNext} title="Вперёд">
              <MdArrowForward size={20} />
            </button>
          </div>
        </div>
      )}

      {/* ── Progress bar ───────────────────────────────────────────────────── */}
      {viewSettings.showProgressInfo && (
        <div className="absolute bottom-0 left-0 right-0 h-1 bg-base-300 z-30">
          <div
            className="h-full bg-primary transition-all duration-300"
            style={{ width: `${fraction * 100}%` }}
          />
        </div>
      )}

      {/* ── PDF container ──────────────────────────────────────────────────── */}
      {/* top/bottom вместо padding: PDFViewer использует clientHeight для page-fit */}
      <div
        ref={containerRef}
        className="absolute left-0 right-0 bg-base-200"
        style={{ top: topOffset, bottom: bottomOffset, overflow: containerOverflow }}
      >
        <div ref={viewerDivRef} className="pdfViewer" />
      </div>

      {/* ── Loading ────────────────────────────────────────────────────────── */}
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center bg-base-200 z-20">
          <div className="text-center">
            <span className="loading loading-spinner loading-lg" />
            <p className="mt-4 text-base-content/70">Загрузка PDF...</p>
          </div>
        </div>
      )}

      {/* ── Error ──────────────────────────────────────────────────────────── */}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-base-200 z-20">
          <div className="text-center text-error">
            <p className="text-lg font-semibold">Ошибка</p>
            <p className="text-sm">{error}</p>
          </div>
        </div>
      )}

      {/* ── Sidebar ────────────────────────────────────────────────────────── */}
      <PdfSidebar
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        tab={sidebarTab}
        onTabChange={setSidebarTab}
        pdfDoc={pdfDocRef.current}
        totalPages={totalPages}
        currentPage={currentPage}
        outline={outlineTree}
        onPageSelect={handlePageSelect}
        onOutlineSelect={handleOutlineSelect}
      />

      {/* ── Settings ───────────────────────────────────────────────────────── */}
      <SettingsDialog
        viewRef={settingsViewRef}
        isOpen={isSettingsDialogOpen}
        onClose={closeSettingsDialog}
        bookFormat="PDF"
      />
    </div>
  );
}
