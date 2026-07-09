'use client';

import { useEffect, useRef, useState, useCallback, useMemo, memo } from 'react';
import { useRouter } from 'next/navigation';
import { Book } from '@/types';
import { useProgressTracker } from '@/components/ProgressTracker';
import { useReaderSettings } from '@/hooks/useReaderSettings';
import { useReaderSettingsStore } from '@/store/readerSettingsStore';
import { resolveBookArrayBuffer } from '@/offline/bookAssetResolver';
import SettingsDialog from '@/components/reader/SettingsDialog';
import DjvuSidebar, { DjvuBookmark } from '@/components/reader/DjvuSidebar';
import ReaderProgressBar from '@/components/reader/ReaderProgressBar';
import RawImage from '@/components/RawImage';
import {
  MdHome, MdList, MdSettings,
  MdArrowBack, MdArrowForward,
  MdAdd, MdRemove,
  MdCropPortrait, MdMenuBook, MdOutlineBook,
  MdFullscreen, MdFullscreenExit,
} from 'react-icons/md';

function IconScrollVertical({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" xmlns="http://www.w3.org/2000/svg">
      <line x1="4" y1="2" x2="4" y2="9" />
      <line x1="16" y1="2" x2="16" y2="9" />
      <line x1="4" y1="9" x2="16" y2="9" />
      <line x1="4" y1="11" x2="16" y2="11" />
      <line x1="4" y1="11" x2="4" y2="18" />
      <line x1="16" y1="11" x2="16" y2="18" />
    </svg>
  );
}

// ─── Типы ────────────────────────────────────────────────────────────────────

interface DjvuViewerProps {
  book: Book;
  format?: string;
  onProgress?: (progress: { cfi: string; fraction: number; sectionId: number }) => void;
  onLoad?: () => void;
}

type PageSize = { width: number; height: number; dpi: number };

/** Кэш хранит PNG Object URL + native-размеры (~0.5MB на страницу вместо 30MB ImageData) */
type CachedPage = { url: string; width: number; height: number; dpi: number };

// ─── Константы ───────────────────────────────────────────────────────────────

const DEFAULT_DPI = 96;
const PAGE_CACHE_MAX = 20; // PNG URL'ы лёгкие (~0.5MB), можно кэшировать больше

const ZOOM_PRESETS = [
  { label: 'По ширине', value: 'page-width' },
  { label: 'Вся страница', value: 'page-fit' },
  { label: '50%', value: '0.5' },
  { label: '75%', value: '0.75' },
  { label: '100%', value: '1' },
  { label: '125%', value: '1.25' },
  { label: '150%', value: '1.5' },
  { label: '200%', value: '2' },
];

// ─── Perf logging ────────────────────────────────────────────────────────────

const PERF = true;
function perfNow() { return performance.now(); }
function perfLog(label: string, startMs: number, extra?: string) {
  if (!PERF) return;
  const dt = (performance.now() - startMs).toFixed(1);
  console.log(`%c[DjVu perf] %c${label} %c${dt}ms${extra ? ' ' + extra : ''}`,
    'color:#888', 'color:#4fc3f7;font-weight:bold', 'color:#aed581');
}

// ─── Кэш страниц (LRU, PNG URLs) ───────────────────────────────────────────

class PagesCache {
  private cache = new Map<number, CachedPage>();

  get(pageNum: number): CachedPage | undefined {
    const entry = this.cache.get(pageNum);
    if (entry) {
      // LRU: переместить в конец
      this.cache.delete(pageNum);
      this.cache.set(pageNum, entry);
    }
    return entry;
  }

  set(pageNum: number, data: CachedPage): void {
    if (this.cache.has(pageNum)) this.cache.delete(pageNum);
    this.cache.set(pageNum, data);
    while (this.cache.size > PAGE_CACHE_MAX) {
      const oldest = this.cache.keys().next().value!;
      const evicted = this.cache.get(oldest);
      if (evicted) URL.revokeObjectURL(evicted.url);
      this.cache.delete(oldest);
    }
  }

  has(pageNum: number): boolean {
    return this.cache.has(pageNum);
  }

  clear(): void {
    this.cache.forEach(entry => URL.revokeObjectURL(entry.url));
    this.cache.clear();
  }
}

// ─── Вспомогательные функции ─────────────────────────────────────────────────

let djvuScriptPromise: Promise<void> | null = null;
function loadDjvuScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if ((window as any).DjVu) return Promise.resolve();
  if (djvuScriptPromise) return djvuScriptPromise;
  djvuScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/api/djvujs';
    script.onload  = () => resolve();
    script.onerror = () => reject(new Error('Не удалось загрузить DjVu.js'));
    document.head.appendChild(script);
  });
  return djvuScriptPromise;
}

function pageFromCfi(cfi?: string | null): number | null {
  if (!cfi?.startsWith('djvu:')) return null;
  const n = parseInt(cfi.slice(5), 10);
  return isNaN(n) ? null : n;
}

/** Вычислить CSS-размер отображения страницы */
function computeDisplaySize(
  imgW: number, imgH: number, dpi: number,
  zoom: string, availW: number, availH: number,
): { displayW: number; displayH: number } {
  const dpiRatio = dpi > 0 ? dpi / DEFAULT_DPI : 1;
  let displayW: number;
  let displayH: number;
  if (zoom === 'page-width') {
    displayW = availW;
    displayH = Math.round(imgH * (availW / imgW));
  } else if (zoom === 'page-fit') {
    const s = Math.min(availW / imgW, availH / imgH);
    displayW = Math.round(imgW * s);
    displayH = Math.round(imgH * s);
  } else {
    const userScale = parseFloat(zoom) || 1;
    displayW = Math.round(imgW * userScale / dpiRatio);
    displayH = Math.round(imgH * userScale / dpiRatio);
  }
  return { displayW: Math.max(displayW, 1), displayH: Math.max(displayH, 1) };
}

// ─── DjvuScrollPage (прокручиваемый режим) ───────────────────────────────────

const DjvuScrollPage = memo(function DjvuScrollPage({
  fetchPage, getFromCache, getActivePage, pageNum, zoom, availableWidth, availableHeight, pageSize, onVisible,
}: {
  fetchPage: (pageNum: number) => Promise<CachedPage | null>;
  getFromCache: (pageNum: number) => CachedPage | undefined;
  getActivePage: () => number;
  pageNum: number;
  zoom: string;
  availableWidth: number;
  availableHeight: number;
  pageSize: PageSize | undefined;
  onVisible: (pageNum: number) => void;
}) {
  const containerRef  = useRef<HTMLDivElement>(null);
  const [cachedPage, setCachedPage] = useState<CachedPage | null>(null);
  const cachedPageRef = useRef<CachedPage | null>(null);
  const loadingRef    = useRef(false);
  const loadTimerRef  = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { displayW, displayH } = useMemo(() => {
    const src = cachedPage ?? pageSize;
    if (!src || !availableWidth) return { displayW: Math.max(availableWidth, 1), displayH: 600 };
    const dpiRatio = src.dpi > 0 ? src.dpi / DEFAULT_DPI : 1;
    let w: number;
    if (zoom === 'page-fit') {
      const s = Math.min(availableWidth / src.width, availableHeight / src.height);
      w = Math.round(src.width * s);
    } else if (zoom === 'page-width') {
      w = availableWidth;
    } else {
      w = Math.round(src.width * (parseFloat(zoom) || 1) / dpiRatio);
    }
    w = Math.max(w, 1);
    return { displayW: w, displayH: Math.max(Math.round(src.height * (w / src.width)), 1) };
  }, [cachedPage, pageSize, zoom, availableWidth, availableHeight]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let mounted = true;
    let intersecting = false;

    const load = async () => {
      if (!mounted || cachedPageRef.current || loadingRef.current) return;
      loadingRef.current = true;
      try {
        const entry = await fetchPage(pageNum);
        if (!mounted) return;
        if (!entry) {
          // Задача отменена (emptyTaskQueue) — перезапустить если страница ещё в зоне
          if (intersecting && !cachedPageRef.current) {
            loadingRef.current = false;
            setTimeout(() => { if (mounted) load(); }, 400);
          }
          return;
        }
        cachedPageRef.current = entry;
        setCachedPage(entry);
      } catch {
        // task cancelled or error
      } finally {
        if (mounted) loadingRef.current = false;
      }
    };

    const loadObs = new IntersectionObserver((entries) => {
      intersecting = entries[0].isIntersecting;
      if (intersecting) {
        if (cachedPageRef.current || loadingRef.current) return;
        // Мгновенный показ если prefetch уже положил страницу в кэш
        const hit = getFromCache(pageNum);
        if (hit) { cachedPageRef.current = hit; setCachedPage(hit); return; }
        if (loadTimerRef.current) return; // уже ждём
        loadTimerRef.current = setTimeout(() => {
          loadTimerRef.current = null;
          // Не грузить страницы, далеко ушедшие от текущей позиции (быстрый скролл)
          if (Math.abs(pageNum - getActivePage()) > 5) return;
          load();
        }, 120);
      } else {
        // страница покинула зону — отменяем отложенную загрузку
        if (loadTimerRef.current) {
          clearTimeout(loadTimerRef.current);
          loadTimerRef.current = null;
        }
      }
    }, { rootMargin: '100% 0px', threshold: 0 });

    const visObs = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) onVisible(pageNum);
    }, { threshold: 0.01 });

    loadObs.observe(el);
    visObs.observe(el);
    return () => {
      mounted = false;
      if (loadTimerRef.current) { clearTimeout(loadTimerRef.current); loadTimerRef.current = null; }
      loadObs.disconnect();
      visObs.disconnect();
    };
  }, [fetchPage, getFromCache, getActivePage, onVisible, pageNum]);

  return (
    <div
      ref={containerRef}
      data-djvu-page={pageNum}
      className="py-1 flex-shrink-0"
      style={{ minHeight: displayH }}
    >
      {cachedPage ? (
        <RawImage
          src={cachedPage.url}
          alt={`Страница ${pageNum}`}
          className="block shadow-md"
          style={{ width: displayW, height: displayH, imageRendering: 'auto', margin: '0 auto' }}
        />
      ) : (
        <div className="bg-base-300 animate-pulse rounded" style={{ width: displayW, height: displayH, margin: '0 auto' }} />
      )}
    </div>
  );
});

// ─── Главный компонент ────────────────────────────────────────────────────────

export default function DjvuViewer({ book, format, onProgress, onLoad }: DjvuViewerProps) {
  const router = useRouter();
  const containerRef    = useRef<HTMLDivElement>(null);
  const scrollRef       = useRef<HTMLDivElement>(null);
  const workerRef       = useRef<any>(null);
  const settingsViewRef = useRef<any>(null);

  const [loading,      setLoading]      = useState(true);
  const [error,        setError]        = useState('');
  const [totalPages,   setTotalPages]   = useState(0);
  const [currentPage,  setCurrentPage]  = useState(1);
  const [fraction,     setFraction]     = useState(0);
  const [zoomPreset,   setZoomPreset]   = useState(() => useReaderSettingsStore.getState().globalViewSettings.djvuZoom ?? 'page-fit');
  const [scaleLabel,   setScaleLabel]   = useState('Страница');
  const [scrollMode,   setScrollMode]   = useState<'page' | 'scroll'>(() => useReaderSettingsStore.getState().globalViewSettings.djvuScrollMode ?? 'page');
  const [spreadMode,   setSpreadMode]   = useState(() => useReaderSettingsStore.getState().globalViewSettings.djvuSpreadMode ?? false);
  const [pageSizes,    setPageSizes]    = useState<PageSize[]>([]);
  const [containerW,   setContainerW]   = useState(0);
  const [containerH,   setContainerH]   = useState(0);
  const [sidebarOpen,      setSidebarOpen]      = useState(false);
  const [sidebarTab,       setSidebarTab]       = useState<'pages' | 'outline'>('pages');
  const [outlineTree,      setOutlineTree]      = useState<DjvuBookmark[]>([]);
  const [pageLoading,      setPageLoading]      = useState(false);
  const [isFullscreen,     setIsFullscreen]     = useState(false);
  const [zoomDropdownOpen, setZoomDropdownOpen] = useState(false);
  const zoomDropdownRef = useRef<HTMLDivElement>(null);

  // Текущие отображаемые страницы (PNG URL + native размеры)
  const [page1, setPage1] = useState<CachedPage | null>(null);
  const [page2, setPage2] = useState<CachedPage | null>(null);

  const { viewSettings, updateSetting, isSettingsDialogOpen, openSettingsDialog, closeSettingsDialog } =
    useReaderSettings(undefined, settingsViewRef);

  const { progress: savedProgress, loading: progressLoading } = useProgressTracker(book.id!);
  const savedProgressRef   = useRef<typeof savedProgress>(null);
  const progressLoadedRef  = useRef(false);
  useEffect(() => {
    savedProgressRef.current = savedProgress;
    if (!progressLoading) progressLoadedRef.current = true;
  }, [savedProgress, progressLoading]);

  useEffect(() => {
    if (!zoomDropdownOpen) return;
    const close = (e: MouseEvent) => {
      if (zoomDropdownRef.current && !zoomDropdownRef.current.contains(e.target as Node))
        setZoomDropdownOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [zoomDropdownOpen]);

  // ─── Refs синхронизированные с state ───────────────────────────────────────
  const renderingRef   = useRef(false);
  const pendingRef     = useRef<number | null>(null);
  const pageRef        = useRef(1);
  const totalRef       = useRef(0);
  const scrollModeRef  = useRef<'page' | 'scroll'>(scrollMode);
  const spreadModeRef  = useRef(spreadMode);
  // Ref для containerW — чтобы fetchPage (useCallback без deps) всегда видел актуальное значение
  const containerWRef  = useRef(0);
  const pageCacheRef          = useRef(new PagesCache());
  const prefetchingRef        = useRef(false);
  const prefetchRestartRef    = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollEndTimerRef     = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflightRef           = useRef(new Map<number, Promise<CachedPage | null>>());
  const suppressScrollVisible = useRef(false);

  // ─── Container size tracking ───────────────────────────────────────────────
  useEffect(() => {
    const update = () => {
      if (containerRef.current) {
        const w = containerRef.current.clientWidth;
        setContainerW(w);
        containerWRef.current = w;
        setContainerH(containerRef.current.clientHeight);
      }
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  // ─── Загрузка одной страницы через worker (PNG URL, с дедупликацией) ───────
  const fetchPage = useCallback(async (pageNum: number): Promise<CachedPage | null> => {
    const cached = pageCacheRef.current.get(pageNum);
    if (cached) {
      if (PERF) perfLog(`fetchPage p${pageNum} CACHE HIT`, perfNow());
      return cached;
    }

    // Дедупликация: если уже идёт загрузка этой страницы — присоединяемся к promise
    const inflight = inflightRef.current.get(pageNum);
    if (inflight) {
      if (PERF) console.log(`[DjVu perf] fetchPage p${pageNum} DEDUP (joining inflight)`);
      return inflight;
    }

    if (!workerRef.current) return null;

    const promise = (async (): Promise<CachedPage | null> => {
      const t0 = perfNow();
      try {
        // maxWidth = DPR × ширина контейнера: на Retina (2x) — удвоенный размер, на 1x — контейнер 1:1
        // Ограничение 2x: encode при 4000px страниц на 1x (dpr=1, container=1154) → 1154px вместо 2308px → PNG ~3× быстрее
        const dpr = Math.min(window.devicePixelRatio ?? 1, 2);
        const maxWidth = containerWRef.current > 0 ? Math.round(containerWRef.current * dpr) : undefined;
        const pngData = await workerRef.current.doc.getPage(pageNum).createPngObjectUrl(
          maxWidth ? { maxWidth } : undefined
        ).run();
        const entry: CachedPage = {
          url: pngData.url,
          width: pngData.width,
          height: pngData.height,
          dpi: pngData.dpi || DEFAULT_DPI,
        };
        pageCacheRef.current.set(pageNum, entry);
        perfLog(`fetchPage p${pageNum} PNG`, t0, `| ${pngData.width}x${pngData.height} dpi=${pngData.dpi} ${(pngData.byteLength / 1024).toFixed(0)}KB`);
        return entry;
      } catch (err: any) {
        if (!String(err).includes('cancel')) console.error('[DjvuViewer] fetchPage:', pageNum, err);
        return null;
      }
    })();

    inflightRef.current.set(pageNum, promise);
    try { return await promise; } finally { inflightRef.current.delete(pageNum); }
  }, []);

  const getFromCache   = useCallback((pageNum: number) => pageCacheRef.current.get(pageNum), []);
  const getActivePage  = useCallback(() => pageRef.current, []);

  // ─── Фоновая предзагрузка соседних страниц ────────────────────────────────
  const prefetchAdjacent = useCallback(async (centerPage: number) => {
    if (prefetchingRef.current) return;
    prefetchingRef.current = true;
    const tPre = perfNow();

    const total = totalRef.current;
    const pagesToPrefetch: number[] = [];

    if (spreadModeRef.current && scrollModeRef.current === 'scroll') {
      // Scroll+spread: следующие 2 пары вперёд + пара назад
      for (let i = 1; i <= 2; i++) {
        const p = centerPage + i * 2;
        if (p <= total)     pagesToPrefetch.push(p);
        if (p + 1 <= total) pagesToPrefetch.push(p + 1);
      }
      if (centerPage - 2 >= 1) pagesToPrefetch.push(centerPage - 2);
      if (centerPage - 1 >= 1) pagesToPrefetch.push(centerPage - 1);
    } else if (spreadModeRef.current) {
      // Page+spread: партнёр + следующий разворот + предыдущий
      const partner = centerPage + 1;
      const nextPair = centerPage + 2;
      const prevPair = centerPage - 2;
      if (partner <= total)      pagesToPrefetch.push(partner);
      if (nextPair <= total)     pagesToPrefetch.push(nextPair);
      if (nextPair + 1 <= total) pagesToPrefetch.push(nextPair + 1);
      if (prevPair >= 1)         pagesToPrefetch.push(prevPair);
      if (prevPair + 1 >= 1)     pagesToPrefetch.push(prevPair + 1);
    } else if (scrollModeRef.current === 'scroll') {
      // Scroll single: следующие 3 вперёд + 1 назад
      for (let i = 1; i <= 3; i++) if (centerPage + i <= total) pagesToPrefetch.push(centerPage + i);
      if (centerPage - 1 >= 1) pagesToPrefetch.push(centerPage - 1);
    } else {
      // Page single: следующая + предыдущая
      if (centerPage + 1 <= total) pagesToPrefetch.push(centerPage + 1);
      if (centerPage - 1 >= 1)     pagesToPrefetch.push(centerPage - 1);
    }

    // Убрать уже закэшированные
    const toFetch = pagesToPrefetch.filter(p => !pageCacheRef.current.has(p));

    if (PERF) {
      if (toFetch.length) {
        console.log(`[DjVu perf] prefetch start: pages [${toFetch.join(',')}] from center p${centerPage}`);
      }
    }

    if (scrollModeRef.current === 'scroll') {
      // Scroll: грузим страницы впереди; если пользователь ушёл далеко — очищаем очередь и выходим
      let aborted = false;
      for (const p of toFetch) {
        if (!workerRef.current) break;
        if (Math.abs(pageRef.current - centerPage) > 3) {
          if (PERF) console.log(`[DjVu perf] prefetch ABORTED: user moved far (center=${centerPage} current=${pageRef.current})`);
          aborted = true;
          break;
        }
        if (p < pageRef.current) continue; // страница уже пролистана
        await fetchPage(p);
      }
      // После abort — debounced restart: ждём 500ms (после retry 400ms текущей страницы),
      // чтобы дать handleScrollVisible возможность стартовать prefetch самостоятельно
      if (aborted && scrollModeRef.current === 'scroll') {
        if (prefetchRestartRef.current) clearTimeout(prefetchRestartRef.current);
        prefetchRestartRef.current = setTimeout(() => {
          prefetchRestartRef.current = null;
          prefetchAdjacent(pageRef.current);
        }, 500);
      }
    } else {
      // Page: последовательно, прерываем если пользователь переключил страницу
      for (const p of toFetch) {
        if (pageRef.current !== centerPage) {
          if (PERF) console.log(`[DjVu perf] prefetch ABORTED (user moved)`);
          break;
        }
        if (!workerRef.current) break;
        await fetchPage(p);
      }
    }

    perfLog(`prefetch done (${toFetch.length} pages)`, tPre);
    prefetchingRef.current = false;
  }, [fetchPage]);

  // ─── Основной рендер страницы (устанавливает page1/page2 state) ───────────
  const renderPage = useCallback(async (pageNum: number) => {
    if (!workerRef.current) return;
    if (renderingRef.current) {
      pendingRef.current = pageNum;
      if (PERF) console.log(`[DjVu perf] renderPage p${pageNum} QUEUED (pending)`);
      return;
    }

    renderingRef.current = true;
    const tRender = perfNow();

    // Кэш: мгновенный показ
    const cachedEntry = pageCacheRef.current.get(pageNum);
    if (cachedEntry) {
      setPage1(cachedEntry);
      setPageLoading(false);
      perfLog(`renderPage p${pageNum} FROM CACHE`, tRender);

      // Вторая страница для разворота
      if (spreadModeRef.current && scrollModeRef.current === 'page') {
        const p2 = pageNum + 1;
        const cached2 = pageCacheRef.current.get(p2);
        if (cached2) {
          setPage2(cached2);
        } else if (p2 <= totalRef.current) {
          setPage2(null); // placeholder
          fetchPage(p2).then(entry => {
            if (entry && pageRef.current === pageNum) setPage2(entry);
          });
        } else {
          setPage2(null);
        }
      } else {
        setPage2(null);
      }

      renderingRef.current = false;
      prefetchAdjacent(pageNum);
      if (pendingRef.current !== null) { const next = pendingRef.current; pendingRef.current = null; renderPage(next); }
      return;
    }

    // Нет в кэше: placeholder + спиннер
    setPage1(null);
    setPage2(null);
    setPageLoading(true);

    try {
      workerRef.current.emptyTaskQueue?.();

      const entry = await fetchPage(pageNum);
      if (!entry) { renderingRef.current = false; setPageLoading(false); return; }

      // Если за время загрузки пользователь ушёл — рендерим pending
      if (pendingRef.current !== null) {
        renderingRef.current = false;
        setPageLoading(false);
        const next = pendingRef.current; pendingRef.current = null;
        renderPage(next);
        return;
      }

      setPage1(entry);
      setPageLoading(false);

      // Вторая страница для разворота
      if (spreadModeRef.current && scrollModeRef.current === 'page') {
        const p2 = pageNum + 1;
        if (p2 <= totalRef.current) {
          const entry2 = await fetchPage(p2);
          if (entry2 && pageRef.current === pageNum) setPage2(entry2);
        }
      }
      perfLog(`renderPage p${pageNum} TOTAL (worker path)`, tRender);
    } catch (err: any) {
      if (!String(err).includes('cancel')) console.error('[DjvuViewer] render:', err);
    } finally {
      renderingRef.current = false;
      setPageLoading(false);
      prefetchAdjacent(pageNum);
      if (pendingRef.current !== null) { const next = pendingRef.current; pendingRef.current = null; renderPage(next); }
    }
  }, [fetchPage, prefetchAdjacent]);

  // ─── Инициализация ───────────────────────────────────────────────────────
  useEffect(() => {
    let mounted = true;
    const pageCache = pageCacheRef.current;
    const init = async () => {
      if (!containerRef.current) return;
      const tInit = perfNow();
      try {
        let t0 = perfNow();
        await loadDjvuScript();
        perfLog('init: loadDjvuScript', t0);
        if (!mounted) return;

        const DjVu = (window as any).DjVu;
        if (!DjVu) throw new Error('DjVu.js не загружен');

        if (!progressLoadedRef.current) {
          t0 = perfNow();
          await new Promise<void>((resolve) => {
            const deadline = Date.now() + 3000;
            const poll = () => { if (progressLoadedRef.current || !mounted || Date.now() >= deadline) resolve(); else setTimeout(poll, 30); };
            poll();
          });
          perfLog('init: waitProgress', t0);
        }
        if (!mounted) return;

        t0 = perfNow();
        const arrayBuffer = await resolveBookArrayBuffer(book, format);
        perfLog('init: arrayBuffer', t0, `| ${(arrayBuffer.byteLength / 1024 / 1024).toFixed(1)}MB`);
        if (!mounted) return;

        t0 = perfNow();
        const worker = new DjVu.Worker();
        workerRef.current = worker;
        await worker.createDocument(arrayBuffer);
        perfLog('init: createDocument', t0);
        if (!mounted) { worker.terminate?.(); return; }

        t0 = perfNow();
        const [total, contents, sizes] = await worker.run(
          worker.doc.getPagesQuantity(),
          worker.doc.getContents(),
          worker.doc.getPagesSizes(),
        );
        perfLog('init: getMetadata', t0, `| ${total} pages`);
        if (!mounted) return;

        totalRef.current = total;
        setTotalPages(total);
        setOutlineTree(contents ?? []);
        setPageSizes(sizes ?? []);
        if (containerRef.current) {
          setContainerW(containerRef.current.clientWidth);
          setContainerH(containerRef.current.clientHeight);
        }

        const prog = savedProgressRef.current;
        let startPage = 1;
        if (prog) {
          const fc = pageFromCfi(prog.locationCfi ?? prog.cfi);
          if (fc)                          startPage = Math.max(1, Math.min(fc, total));
          else if (prog.sectionIndex != null) startPage = prog.sectionIndex + 1;
          else if (prog.fraction)          startPage = Math.max(1, Math.round(prog.fraction * total));
        }

        pageRef.current = startPage;
        setCurrentPage(startPage);
        const f = startPage / total;
        setFraction(f);
        onProgress?.({ cfi: `djvu:${startPage}`, fraction: f, sectionId: startPage - 1 });

        if (scrollModeRef.current === 'page') {
          t0 = perfNow();
          await renderPage(startPage);
          perfLog('init: renderPage (first)', t0);
          if (!mounted) return;
        }

        perfLog('init: TOTAL', tInit);
        setLoading(false);
        onLoad?.();
      } catch (err) {
        if (!mounted) return;
        console.error('[DjvuViewer] init:', err);
        setError(err instanceof Error ? err.message : 'Ошибка инициализации DjVu viewer');
        setLoading(false);
      }
    };
    init();
    return () => {
      mounted = false;
      if (prefetchRestartRef.current) { clearTimeout(prefetchRestartRef.current); prefetchRestartRef.current = null; }
      if (scrollEndTimerRef.current) { clearTimeout(scrollEndTimerRef.current); scrollEndTimerRef.current = null; }
      pageCache.clear();
      if (workerRef.current) {
        try { workerRef.current.cancelAllTasks?.(); } catch {}
        try { workerRef.current.terminate?.(); } catch {}
        workerRef.current = null;
      }
    };
  }, [book.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ─── Восстановление позиции в scroll-режиме после завершения инициализации ──
  useEffect(() => {
    if (loading) return;
    if (scrollModeRef.current !== 'scroll') return;
    suppressScrollVisible.current = true;
    requestAnimationFrame(() => {
      scrollRef.current
        ?.querySelector(`[data-djvu-page="${pageRef.current}"]`)
        ?.scrollIntoView({ behavior: 'instant', block: 'start' });
      setTimeout(() => { suppressScrollVisible.current = false; }, 200);
    });
  }, [loading]);

  // ─── Переключение scroll/page → перерисовать / восстановить позицию ─────────
  useEffect(() => {
    if (scrollMode === 'page' && !loading && workerRef.current) {
      renderPage(pageRef.current);
    } else if (scrollMode === 'scroll') {
      suppressScrollVisible.current = true;
      requestAnimationFrame(() => {
        scrollRef.current
          ?.querySelector(`[data-djvu-page="${pageRef.current}"]`)
          ?.scrollIntoView({ behavior: 'instant', block: 'start' });
        setTimeout(() => { suppressScrollVisible.current = false; }, 200);
      });
    }
  }, [loading, renderPage, scrollMode]);

  // ─── Переключение spread → перерисовать / восстановить позицию ───────────
  useEffect(() => {
    if (scrollModeRef.current === 'page' && !loading && workerRef.current) {
      renderPage(pageRef.current);
    } else if (scrollModeRef.current === 'scroll') {
      suppressScrollVisible.current = true;
      requestAnimationFrame(() => {
        scrollRef.current
          ?.querySelector(`[data-djvu-page="${pageRef.current}"]`)
          ?.scrollIntoView({ behavior: 'instant', block: 'start' });
        setTimeout(() => { suppressScrollVisible.current = false; }, 200);
      });
    }
  }, [loading, renderPage, spreadMode]);

  // ─── Навигация ────────────────────────────────────────────────────────────
  const emitProgress = useCallback((p: number, total: number) => {
    const f = p / total;
    setFraction(f);
    onProgress?.({ cfi: `djvu:${p}`, fraction: f, sectionId: p - 1 });
  }, [onProgress]);

  const goToPage = useCallback((page: number) => {
    const total = totalRef.current;
    const p = Math.max(1, Math.min(page, total));
    if (p === pageRef.current && scrollModeRef.current !== 'scroll') return;
    pageRef.current = p;
    setCurrentPage(p);
    emitProgress(p, total);
    if (scrollModeRef.current === 'scroll') {
      scrollRef.current?.querySelector(`[data-djvu-page="${p}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      renderPage(p);
    }
  }, [emitProgress, renderPage]);

  const pageStep = () => spreadModeRef.current ? 2 : 1;
  const handlePrev = useCallback(() => goToPage(pageRef.current - pageStep()), [goToPage]);
  const handleNext = useCallback(() => goToPage(pageRef.current + pageStep()), [goToPage]);

  const handlePageSelect = useCallback((p: number) => { goToPage(p); setSidebarOpen(false); }, [goToPage]);
  const handleOutlineSelect = useCallback(async (url: string) => {
    if (!workerRef.current) return;
    try { const p = await workerRef.current.doc.getPageNumberByUrl(url).run(); if (p != null) goToPage(p); } catch {}
    setSidebarOpen(false);
  }, [goToPage]);

  // ─── Scroll end: сброс очереди воркера при остановке скролла ────────────────
  const handleScroll = useCallback(() => {
    if (scrollEndTimerRef.current) clearTimeout(scrollEndTimerRef.current);
    scrollEndTimerRef.current = setTimeout(() => {
      scrollEndTimerRef.current = null;
      if (!scrollRef.current) return;
      // Определить ближайшую видимую страницу по DOM (актуально после скролла через скроллбар)
      const containerRect = scrollRef.current.getBoundingClientRect();
      const centerY = containerRect.top + containerRect.height / 2;
      let closestPage = pageRef.current;
      let closestDist = Infinity;
      scrollRef.current.querySelectorAll<HTMLElement>('[data-djvu-page]').forEach(el => {
        const rect = el.getBoundingClientRect();
        const dist = Math.abs(rect.top + rect.height / 2 - centerY);
        if (dist < closestDist) { closestDist = dist; closestPage = Number(el.dataset.djvuPage); }
      });
      if (closestPage !== pageRef.current && !suppressScrollVisible.current) {
        pageRef.current = closestPage;
        setCurrentPage(closestPage);
        emitProgress(closestPage, totalRef.current);
      }
      if (!prefetchingRef.current) prefetchAdjacent(closestPage);
    }, 150);
  }, [prefetchAdjacent, emitProgress]);

  // ─── Переключение режимов ─────────────────────────────────────────────────
  const handleScrollModeChange = useCallback((mode: 'page' | 'scroll') => {
    scrollModeRef.current = mode;
    setScrollMode(mode);
    updateSetting('djvuScrollMode', mode);
  }, [updateSetting]);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen();
    } else {
      document.exitFullscreen();
    }
  }, []);

  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);

  const handleSpreadToggle = useCallback(() => {
    const newVal = !spreadModeRef.current;
    spreadModeRef.current = newVal;
    setSpreadMode(newVal);
    updateSetting('djvuSpreadMode', newVal);
  }, [updateSetting]);

  // ─── Zoom ────────────────────────────────────────────────────────────────
  const handleZoomPreset = useCallback((value: string) => {
    setZoomPreset(value);
    const presetLabel = ZOOM_PRESETS.find(p => p.value === value)?.label;
    if (presetLabel) {
      setScaleLabel(presetLabel);
    } else {
      const n = parseFloat(value);
      setScaleLabel(isNaN(n) ? value : `${Math.round(n * 100)}%`);
    }
    updateSetting('djvuZoom', value);
  }, [updateSetting]);

  const effectiveScale = useCallback(() => {
    const cur = parseFloat(zoomPreset);
    if (!isNaN(cur)) return cur;
    const ps = pageSizes[0];
    if (!ps || !containerW) return 1;
    // page-fit/page-width рендерятся без dpiRatio, а числовой зум делит на него.
    // Чтобы получить эквивалентный числовой userScale, нужно умножить визуальный масштаб на dpiRatio.
    const dpiRatio = ps.dpi > 0 ? ps.dpi / DEFAULT_DPI : 1;
    if (zoomPreset === 'page-fit') {
      const s = Math.min(containerW / ps.width, (containerH || 600) / ps.height);
      return s * dpiRatio;
    }
    // page-width
    return (containerW / ps.width) * dpiRatio;
  }, [zoomPreset, pageSizes, containerW, containerH]);

  const handleZoomIn = useCallback(() => {
    const next = Math.round((effectiveScale() + 0.05) * 100) / 100;
    handleZoomPreset(String(next));
  }, [effectiveScale, handleZoomPreset]);

  const handleZoomOut = useCallback(() => {
    const next = Math.round((effectiveScale() - 0.05) * 100) / 100;
    if (next >= 0.1) handleZoomPreset(String(next));
  }, [effectiveScale, handleZoomPreset]);

  // ─── Scroll: обновление текущей страницы ─────────────────────────────────
  const handleScrollVisible = useCallback((pageNum: number) => {
    if (scrollModeRef.current !== 'scroll' || pageNum === pageRef.current) return;
    if (suppressScrollVisible.current) return;
    pageRef.current = pageNum;
    setCurrentPage(pageNum);
    emitProgress(pageNum, totalRef.current);
    prefetchAdjacent(pageNum);
  }, [emitProgress, prefetchAdjacent]);

  // ─── Клавиатура ──────────────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (sidebarOpen || isSettingsDialogOpen) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowLeft')  handlePrev();
      if (e.key === 'ArrowRight') handleNext();
      if (e.key === '+' || e.key === '=') handleZoomIn();
      if (e.key === '-') handleZoomOut();
      if (e.key === '*') handleZoomPreset('page-fit');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handlePrev, handleNext, handleZoomIn, handleZoomOut, handleZoomPreset, sidebarOpen, isSettingsDialogOpen]);

  // ─── Computed display sizes ───────────────────────────────────────────────
  const topOffset    = viewSettings.showHeader       ? '3.5rem'  : '0';
  const bottomOffset = viewSettings.showProgressInfo ? '0.25rem' : '0';

  const filterStyle = (() => {
    const b = viewSettings.pdfBrightness ?? 1;
    const c = viewSettings.pdfContrast   ?? 1;
    const parts: string[] = [];
    if (b !== 1) parts.push(`brightness(${b})`);
    if (c !== 1) parts.push(`contrast(${c})`);
    return parts.join(' ') || undefined;
  })();

  const displayScaleLabel = (() => {
    if (scaleLabel) return scaleLabel;
    if (zoomPreset === 'page-fit')   return 'Страница';
    if (zoomPreset === 'page-width') return 'По ш.';
    const n = parseFloat(zoomPreset);
    return isNaN(n) ? zoomPreset : `${Math.round(n * 100)}%`;
  })();

  const spreadSlotW = containerW ? Math.max(Math.floor((containerW - 8) / 2), 1) : 400;
  const availW = spreadMode ? spreadSlotW : containerW;
  const availH = containerH || 600;

  // Display sizes для page mode (мемоизация через useMemo не нужна — вычисление тривиальное)
  const display1 = page1 ? computeDisplaySize(page1.width, page1.height, page1.dpi, zoomPreset, availW, availH) : null;
  const display2 = page2 ? computeDisplaySize(page2.width, page2.height, page2.dpi, zoomPreset, availW, availH) : null;

  // Placeholder sizes из pageSizes (когда страница ещё не загружена)
  const ph1Size = !page1 && pageSizes[currentPage - 1]
    ? computeDisplaySize(pageSizes[currentPage - 1].width, pageSizes[currentPage - 1].height, pageSizes[currentPage - 1].dpi, zoomPreset, availW, availH)
    : null;
  const ph2Size = spreadMode && !page2 && currentPage < totalPages && pageSizes[currentPage]
    ? computeDisplaySize(pageSizes[currentPage].width, pageSizes[currentPage].height, pageSizes[currentPage].dpi, zoomPreset, availW, availH)
    : null;

  return (
    <div className="relative w-full h-full">

      {/* ── Header ──────────────────────────────────────────────────────────── */}
      {viewSettings.showHeader && (
        <div className="absolute top-0 left-0 right-0 h-14 bg-base-100 shadow-md z-30 flex items-center px-2 gap-1" onMouseDown={(e) => e.preventDefault()}>

          <button tabIndex={-1} className="btn btn-ghost btn-square flex-shrink-0" onClick={() => router.back()} title="Назад">
            <MdHome size={22} />
          </button>
          <button tabIndex={-1} className="btn btn-ghost btn-square flex-shrink-0" onClick={() => setSidebarOpen(true)} title="Страницы">
            <MdList size={24} />
          </button>

          <div className="min-w-0 flex-1 px-1 hidden sm:block">
            <p className="text-xs text-base-content/50 truncate leading-none">{book.title}</p>
            {totalPages > 0 && (
              <p className="text-sm font-medium leading-none mt-0.5">{currentPage} / {totalPages}</p>
            )}
          </div>

          {/* Zoom */}
          <div className="flex items-center gap-0.5 flex-shrink-0">
            <button tabIndex={-1} className="btn btn-ghost btn-xs btn-square" onClick={handleZoomOut} title="Уменьшить"><MdRemove size={16} /></button>
            <div ref={zoomDropdownRef} className="relative" onMouseDown={(e) => e.stopPropagation()}>
              <button
                tabIndex={-1}
                className="btn btn-ghost btn-xs px-1.5 min-w-[3.5rem] text-xs font-mono"
                title="Масштаб"
                onMouseDown={(e) => { e.preventDefault(); setZoomDropdownOpen((o) => !o); }}
              >
                {displayScaleLabel}
              </button>
              {zoomDropdownOpen && (
                <ul className="absolute top-full left-1/2 -translate-x-1/2 z-50 menu menu-xs bg-base-100 shadow-lg rounded-box w-40 p-1 mt-1">
                  {ZOOM_PRESETS.map((p) => (
                    <li key={p.value}>
                      <button
                        onMouseDown={(e) => { e.preventDefault(); handleZoomPreset(p.value); setZoomDropdownOpen(false); }}
                      >{p.label}</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <button tabIndex={-1} className="btn btn-ghost btn-xs btn-square" onClick={handleZoomIn} title="Увеличить"><MdAdd size={16} /></button>
          </div>

          {/* Scroll mode + spread */}
          <div className="flex items-center gap-0.5 flex-shrink-0">
            <button
              tabIndex={-1} className="btn btn-ghost btn-square"
              onClick={() => handleScrollModeChange(scrollMode === 'page' ? 'scroll' : 'page')}
              title={scrollMode === 'page' ? 'Прокрутка' : 'По страницам'}
            >
              {scrollMode === 'page' ? <IconScrollVertical size={20} /> : <MdCropPortrait size={20} />}
            </button>
            <button
              tabIndex={-1} className="btn btn-ghost btn-square"
              onClick={handleSpreadToggle}
              title={spreadMode ? 'Убрать разворот' : 'Разворот (2 страницы)'}
            >
              {spreadMode ? <MdOutlineBook size={20} /> : <MdMenuBook size={20} />}
            </button>
          </div>

          {/* Settings / nav */}
          <div className="flex items-center gap-0.5 flex-shrink-0">
            <button tabIndex={-1} className="btn btn-ghost btn-square" onClick={toggleFullscreen} title={isFullscreen ? 'Выйти из полного экрана' : 'Полный экран'}>
              {isFullscreen ? <MdFullscreenExit size={20} /> : <MdFullscreen size={20} />}
            </button>
            <button tabIndex={-1} className="btn btn-ghost btn-square" onClick={() => openSettingsDialog('')} title="Настройки"><MdSettings size={20} /></button>
            <button tabIndex={-1} className="btn btn-ghost btn-square" onClick={handlePrev} title="Предыдущая"><MdArrowBack size={20} /></button>
            <button tabIndex={-1} className="btn btn-ghost btn-square" onClick={handleNext} title="Следующая"><MdArrowForward size={20} /></button>
          </div>
        </div>
      )}

      {/* Progress bar */}
      {viewSettings.showProgressInfo && (
        <ReaderProgressBar
          fraction={fraction}
          onSeek={(f) => {
            if (totalPages > 0) goToPage(Math.max(1, Math.round(f * totalPages)));
          }}
        />
      )}

      {/* ── DjVu container ───────────────────────────────────────────────────── */}
      <div
        ref={containerRef}
        className="absolute left-0 right-0 bg-base-200"
        style={{ top: topOffset, bottom: bottomOffset, filter: filterStyle }}
      >
        {/* Постраничный режим (img + CSS resize, 0ms масштабирование) */}
        {scrollMode === 'page' && (
          <div className="w-full h-full overflow-auto flex">
          <div className="m-auto flex items-center gap-2">
            {/* Слот 1 */}
            {display1 ? (
              <RawImage
                src={page1!.url}
                alt={`Страница ${currentPage}`}
                className="block shadow-md flex-shrink-0"
                style={{ width: display1.displayW, height: display1.displayH, imageRendering: 'auto' }}
              />
            ) : ph1Size ? (
              <div
                className="bg-base-300 rounded shadow-md flex-shrink-0 flex items-center justify-center"
                style={{ width: ph1Size.displayW, height: ph1Size.displayH }}
              >
                {pageLoading && <span className="loading loading-spinner loading-md" />}
              </div>
            ) : null}

            {/* Слот 2 (spread) */}
            {spreadMode && (
              display2 ? (
                <RawImage
                  src={page2!.url}
                  alt={`Страница ${currentPage + 1}`}
                  className="block shadow-md flex-shrink-0"
                  style={{ width: display2.displayW, height: display2.displayH, imageRendering: 'auto' }}
                />
              ) : ph2Size ? (
                <div
                  className="bg-base-300 rounded shadow-md flex-shrink-0 flex items-center justify-center"
                  style={{ width: ph2Size.displayW, height: ph2Size.displayH }}
                >
                  {pageLoading && <span className="loading loading-spinner loading-md" />}
                </div>
              ) : null
            )}
          </div>
          </div>
        )}

        {/* Прокручиваемый режим */}
        {scrollMode === 'scroll' && totalPages > 0 && (
          <div ref={scrollRef} className="w-full h-full overflow-y-auto overflow-x-hidden" onScroll={handleScroll}>
            {spreadMode
              ? Array.from({ length: Math.ceil(totalPages / 2) }, (_, i) => {
                  const p1 = i * 2 + 1;
                  const p2 = i * 2 + 2;
                  return (
                    <div key={i} style={{ display: 'flex', gap: '0.5rem', width: 'fit-content', margin: '0 auto' }}>
                      <DjvuScrollPage fetchPage={fetchPage} getFromCache={getFromCache} getActivePage={getActivePage} pageNum={p1} zoom={zoomPreset}
                        availableWidth={spreadSlotW} availableHeight={availH} pageSize={pageSizes[p1 - 1]} onVisible={handleScrollVisible} />
                      {p2 <= totalPages && (
                        <DjvuScrollPage fetchPage={fetchPage} getFromCache={getFromCache} getActivePage={getActivePage} pageNum={p2} zoom={zoomPreset}
                          availableWidth={spreadSlotW} availableHeight={availH} pageSize={pageSizes[p2 - 1]} onVisible={handleScrollVisible} />
                      )}
                    </div>
                  );
                })
              : Array.from({ length: totalPages }, (_, i) => i + 1).map(n => (
                  <DjvuScrollPage key={n} fetchPage={fetchPage} getFromCache={getFromCache} getActivePage={getActivePage} pageNum={n} zoom={zoomPreset}
                    availableWidth={containerW} availableHeight={availH} pageSize={pageSizes[n - 1]} onVisible={handleScrollVisible} />
                ))
            }
          </div>
        )}
      </div>

      {/* Loading */}
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center bg-base-200 z-20">
          <div className="text-center">
            <span className="loading loading-spinner loading-lg" />
            <p className="mt-4 text-base-content/70">Загрузка DjVu...</p>
          </div>
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-base-200 z-20">
          <div className="text-center text-error">
            <p className="text-lg font-semibold">Ошибка</p>
            <p className="text-sm">{error}</p>
          </div>
        </div>
      )}

      <DjvuSidebar
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        tab={sidebarTab}
        onTabChange={setSidebarTab}
        fetchPage={fetchPage} getFromCache={getFromCache} getActivePage={getActivePage}
        totalPages={totalPages}
        currentPage={currentPage}
        outline={outlineTree}
        onPageSelect={handlePageSelect}
        onOutlineSelect={handleOutlineSelect}
      />
      <SettingsDialog
        viewRef={settingsViewRef}
        isOpen={isSettingsDialogOpen}
        onClose={closeSettingsDialog}
        bookFormat="DJVU"
      />
    </div>
  );
}
