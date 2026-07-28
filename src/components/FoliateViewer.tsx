'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { Book, BookSection } from '@/types';
import { useProgressTracker } from '@/components/ProgressTracker';
import TOCSidebar from '@/components/TOCSidebar';
import SettingsDialog from '@/components/reader/SettingsDialog';
import DebugPanel from '@/components/DebugPanel';
import ReaderProgressBar from '@/components/reader/ReaderProgressBar';
import { useReaderSettings } from '@/hooks/useReaderSettings';
import { resolveBookFile, resolveBookSections } from '@/offline/bookAssetResolver';
import { MdList, MdHome, MdArrowBack, MdArrowForward, MdSettings, MdSkipNext, MdCropPortrait, MdFullscreen, MdFullscreenExit } from 'react-icons/md';
import { IconScrollVertical } from '@/components/reader/icons';

interface FoliateViewerProps {
  book: Book;
  format?: string;
  onBack: () => void;
  onProgress?: (progress: { cfi: string; fraction: number; sectionId: number }) => void;
  onLoad?: () => void;
}

const BOOK_OPEN_TIMEOUT_MS = 30_000;
const NAVIGATION_TIMEOUT_MS = 20_000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timeout);
        resolve(value);
      },
      (error) => {
        clearTimeout(timeout);
        reject(error);
      },
    );
  });
}

// Flatten nested TOC items into flat array with level info
function flattenTOC(items: any[], bookId: number, level = 0): BookSection[] {
  const result: BookSection[] = [];
  let idx = 0;
  function traverse(items: any[], level: number) {
    for (const item of items) {
      result.push({
        id: idx,
        bookId,
        index: idx,
        title: item.label || `Глава ${idx + 1}`,
        href: item.href || '',
        isLinear: true,
        level,
      });
      idx++;
      if (item.subitems?.length) {
        traverse(item.subitems, level + 1);
      }
    }
  }
  traverse(items, level);
  return result;
}

export default function FoliateViewer({ book, format, onBack, onProgress, onLoad }: FoliateViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<any>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [currentSectionIndex, setCurrentSectionIndex] = useState(0);
  const [currentTocHref, setCurrentTocHref] = useState('');
  const [currentTocLabel, setCurrentTocLabel] = useState('');
  const [tocOpen, setTocOpen] = useState(false);
  const [sections, setSections] = useState<BookSection[]>([]);
  const [fraction, setFraction] = useState(0);
  const [locationCfi, setLocationCfi] = useState<string>('');
  const [atScrollEnd, setAtScrollEnd] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const totalSectionsRef = useRef(0);

  // Settings hook WITH viewRef so it can apply settings to the reader
  const {
    viewSettings,
    updateSetting,
    applyAllSettings,
    isSettingsDialogOpen,
    openSettingsDialog,
    closeSettingsDialog,
  } = useReaderSettings(undefined, viewRef);

  // Load saved progress
  const { progress: savedProgress, loading: progressLoading } = useProgressTracker(book.id!);

  // Keep refs so initViewer can read latest values without being in its dep array
  const savedProgressRef = useRef<typeof savedProgress>(null);
  const progressLoadedRef = useRef(false);
  useEffect(() => {
    savedProgressRef.current = savedProgress;
    if (!progressLoading) progressLoadedRef.current = true;
  }, [savedProgress, progressLoading]);

  useEffect(() => {
    let mounted = true;

    const initViewer = async () => {
      if (!containerRef.current || !book) return;

      try {
        // @ts-ignore - foliate-js не имеет типов
        const { View } = await import('foliate-js/view.js');
        if (!mounted) return;

        const file = await resolveBookFile(book, format);
        if (!mounted) return;

        // Wait for progress API (usually instant, max 3s)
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

        if (!customElements.get('foliate-view')) {
          customElements.define('foliate-view', View);
        }

        // Create the view element only after all async work is done
        const view = document.createElement('foliate-view') as any;
        containerRef.current.innerHTML = '';
        containerRef.current.appendChild(view);
        viewRef.current = view;

        setLoading(true);

        // readyToShow: true once navigation to saved position is complete.
        // Prevents showing content at position 0 before jumping to saved position.
        let settingsApplied = false;
        let readyToShow = false;

        const tryShowContent = () => {
          if (readyToShow && !settingsApplied) {
            settingsApplied = true;
            applyAllSettings();
            setLoading(false);
            onLoad?.();
          }
        };

        // Forward keyboard and mouse events from iframe documents to the parent handler
        view.addEventListener('load', (e: any) => {
          const doc: Document = e.detail?.doc;
          if (!doc) return;
          doc.addEventListener('keydown', handleKeyDown);
          // Re-dispatch mousemove with translated coordinates so the progress bar
          // can detect cursor proximity even when the cursor is inside the iframe.
          doc.addEventListener('mousemove', (me: MouseEvent) => {
            const iframe = doc.defaultView?.frameElement;
            if (!iframe) return;
            const rect = iframe.getBoundingClientRect();
            window.dispatchEvent(new MouseEvent('mousemove', {
              clientX: rect.left + me.clientX,
              clientY: rect.top  + me.clientY,
            }));
          });
        });

        // Attach listeners BEFORE view.open() so initial relocate is captured
        view.addEventListener('relocate', (e: any) => {
          const detail = e.detail;
          setFraction(detail.fraction ?? 0);
          setLocationCfi(detail.cfi || '');

          const sectionTotal = detail.section?.total ?? totalSectionsRef.current;
          if (sectionTotal > 0) totalSectionsRef.current = sectionTotal;

          if (detail.section?.current !== undefined) {
            setCurrentSectionIndex(detail.section.current);
          }

          if (detail.tocItem) {
            setCurrentTocHref(detail.tocItem.href || '');
            setCurrentTocLabel(detail.tocItem.label || '');
          }

          if (onProgress && detail.cfi) {
            onProgress({
              cfi: detail.cfi,
              fraction: detail.fraction || 0,
              sectionId: detail.section?.current ?? 0,
            });
          }

          tryShowContent();
        });

        view.addEventListener('error', (e: any) => {
          console.error('[FoliateViewer] Error:', e);
          if (mounted) {
            setError(e.detail?.message || 'Failed to load book');
            setLoading(false);
          }
        });

        await withTimeout(
          view.open(file),
          BOOK_OPEN_TIMEOUT_MS,
          'Превышено время подготовки книги',
        );
        if (!mounted) return;

        const navigate = async (target: string | number) => {
          const resolved = await withTimeout(
            view.goTo(target),
            NAVIGATION_TIMEOUT_MS,
            'Превышено время загрузки раздела книги',
          );
          // Foliate logs navigation errors internally and resolves without a
          // value. Convert that silent failure into a recoverable UI error.
          if (!resolved) throw new Error('Не удалось загрузить раздел книги');
        };

        // Restore saved progress (or navigate to start to trigger initial render)
        const savedProg = savedProgressRef.current;
        if (savedProg) {
          const cfi = savedProg.locationCfi || savedProg.cfi;
          let restored = false;
          if (cfi) {
            try {
              await navigate(cfi);
              restored = true;
            } catch (restoreError) {
              // A stale CFI can remain after the underlying file is replaced.
              // Fall back to the section index instead of making the book
              // impossible to open.
              console.warn('[FoliateViewer] Saved position is no longer valid:', restoreError);
            }
          }
          if (!restored) {
            const sectionIndex = savedProg.sectionIndex ?? 0;
            try {
              await navigate(sectionIndex);
            } catch (sectionError) {
              if (sectionIndex === 0) throw sectionError;
              await navigate(0);
            }
          }
          if (!mounted) return;
          setCurrentSectionIndex(savedProg.sectionIndex ?? 0);
          setFraction(savedProg.fraction ?? 0);
        } else {
          // No saved progress — goTo(0) triggers the first page render
          await navigate(0);
          if (!mounted) return;
        }

        // All navigation done — show content (calls tryShowContent if relocate already fired,
        // otherwise tryShowContent will fire on the next relocate event)
        readyToShow = true;
        tryShowContent();

        // Load TOC sections
        setTimeout(() => loadSections(view), 200);

      } catch (err) {
        console.error('Viewer init error:', err);
        if (mounted) {
          setError(err instanceof Error ? err.message : 'Не удалось инициализировать читалку');
          setLoading(false);
        }
      }
    };

    initViewer();

    return () => {
      mounted = false;
      if (viewRef.current) {
        viewRef.current.close?.();
        viewRef.current = null;
      }
    };
  }, [book.id]);  // eslint-disable-line react-hooks/exhaustive-deps

  const loadSections = async (view: any) => {
    // Try API first (cached)
    try {
      const resolvedSections = await resolveBookSections(book.id!);
      if (resolvedSections?.length) {
        setSections(resolvedSections);
        return;
      }
    } catch {
      // fall through
    }

    // Try TOC tree from view.book.toc
    if (view.book?.toc?.length > 0) {
      const tocSections = flattenTOC(view.book.toc, book.id!);
      setSections(tocSections);
      return;
    }

    // Fallback: flat sections from view.book.sections
    if (view.book?.sections) {
      const sectionsData: BookSection[] = view.book.sections.map((s: any, i: number) => ({
        id: i,
        bookId: book.id!,
        index: i,
        title: s.label || s.id || `Глава ${i + 1}`,
        href: s.id || '',
        isLinear: s.linear !== 'no',
        level: 0,
      }));
      setSections(sectionsData);
    }
  };

  const handlePrevSection = useCallback(async () => {
    const view = viewRef.current;
    if (!view) return;
    const r = view.renderer;
    if (r?.atStart && (r?.start ?? 1) <= 0) return;
    try { await view.prev(); } catch {
      // ignore boundary errors to prevent renderer lock-up
    }
  }, []);

  const handleNextSection = useCallback(async () => {
    const view = viewRef.current;
    if (!view) return;
    // renderer.atEnd alone fires too early (pages-2 buffer), combine with scroll position
    const r = view.renderer;
    if (r?.atEnd && (r?.viewSize - r?.end) <= 5) return;
    try { await view.next(); } catch {
      // ignore boundary errors to prevent renderer lock-up
    }
  }, []);

  const tocOpenRef = useRef(false);
  const settingsOpenRef = useRef(false);
  useEffect(() => { tocOpenRef.current = tocOpen; }, [tocOpen]);
  useEffect(() => { settingsOpenRef.current = isSettingsDialogOpen; }, [isSettingsDialogOpen]);

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (tocOpenRef.current || settingsOpenRef.current) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === 'ArrowLeft') handlePrevSection();
    if (e.key === 'ArrowRight') handleNextSection();
  }, [handlePrevSection, handleNextSection]);

  // Global keyboard: parent window
  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);


  const toggleScrollMode = () => {
    if (viewSettings.scrolled) setAtScrollEnd(false);
    updateSetting('scrolled', !viewSettings.scrolled);
  };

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

  // Poll scroll position in scroll mode to detect when the reader reaches the end of a section
  useEffect(() => {
    if (!viewSettings.scrolled) {
      setAtScrollEnd(false);
      return;
    }

    const check = () => {
      const renderer = viewRef.current?.renderer;
      if (!renderer) return;
      setAtScrollEnd(renderer.viewSize - renderer.end <= 5 && !renderer.atEnd);
    };

    // Renderer dispatches 'scroll' on itself (paginator.js:559) and 'relocate' after scroll settles
    // Wait for renderer to be ready (it's set asynchronously in initViewer)
    const waitForRenderer = setInterval(() => {
      const renderer = viewRef.current?.renderer;
      if (!renderer) return;
      clearInterval(waitForRenderer);
      renderer.addEventListener('scroll', check);
      renderer.addEventListener('relocate', check);
      check();
    }, 100);

    return () => {
      clearInterval(waitForRenderer);
      const renderer = viewRef.current?.renderer;
      renderer?.removeEventListener('scroll', check);
      renderer?.removeEventListener('relocate', check);
    };
  }, [viewSettings.scrolled]);

  // Determine the current title to display
  const headerTitle = currentTocLabel || sections.find(s => s.href === currentTocHref)?.title || book.title;

  const showClickZones = !loading && !viewSettings.scrolled && !viewSettings.disableClick;
  // Zone width matches the foliate gap setting so they sit in the page margins
  const zoneWidth = `${Math.max(viewSettings.gapPercent ?? 5, 4)}%`;
  const topOffset = viewSettings.showHeader ? '3.5rem' : '0';
  const bottomOffset = viewSettings.showProgressInfo ? '0.25rem' : '0';

  return (
    <div className="relative w-full h-full">

      {/* Header */}
      {viewSettings.showHeader && (
        <div className="absolute top-0 left-0 right-0 h-14 bg-base-100 shadow-md z-30 flex items-center px-4 gap-1" onMouseDown={(e) => e.preventDefault()}>
          <button
            tabIndex={-1} className="btn btn-ghost btn-square shrink-0"
            onClick={onBack}
            title="Назад"
          >
            <MdHome size={22} />
          </button>

          <div
            className="flex items-center gap-2 min-w-0 cursor-pointer flex-1"
            onClick={() => setTocOpen(true)}
            title="Содержание"
          >
            <div className="btn btn-ghost btn-square shrink-0 pointer-events-none flex items-center justify-center">
              <MdList size={24} />
            </div>
            <div className="min-w-0">
              <p className="text-xs text-base-content/50 truncate">{book.title}</p>
              <p className="font-semibold text-sm truncate">{headerTitle}</p>
            </div>
          </div>

          {process.env.NODE_ENV === 'development' && (
            <DebugPanel
              book={book}
              fraction={fraction}
              locationCfi={locationCfi}
              currentSectionIndex={currentSectionIndex}
              sections={sections}
              totalSections={totalSectionsRef.current || sections.length}
              savedProgress={savedProgress}
            />
          )}

          <div className="flex items-center gap-1 shrink-0">
            <button
              tabIndex={-1} className="btn btn-ghost btn-square"
              onClick={toggleScrollMode}
              title={viewSettings.scrolled ? 'Режим страниц' : 'Режим прокрутки'}
            >
              {viewSettings.scrolled
                ? <MdCropPortrait size={20} />
                : <IconScrollVertical size={20} />
              }
            </button>
            <button
              tabIndex={-1} className="btn btn-ghost btn-square"
              onClick={toggleFullscreen}
              title={isFullscreen ? 'Выйти из полного экрана' : 'Полный экран'}
            >
              {isFullscreen ? <MdFullscreenExit size={20} /> : <MdFullscreen size={20} />}
            </button>
            <button
              tabIndex={-1} className="btn btn-ghost btn-square"
              onClick={() => openSettingsDialog('')}
              title="Настройки читалки"
            >
              <MdSettings size={20} />
            </button>
            <button
              tabIndex={-1} className="btn btn-ghost btn-square"
              onClick={handlePrevSection}
              title="Предыдущая страница"
            >
              <MdArrowBack size={20} />
            </button>
            <button
              tabIndex={-1} className="btn btn-ghost btn-square"
              onClick={handleNextSection}
              title="Следующая страница"
            >
              <MdArrowForward size={20} />
            </button>
          </div>
        </div>
      )}

      {/* Progress bar */}
      {viewSettings.showProgressInfo && (
        <ReaderProgressBar
          fraction={fraction}
          onSeek={(f) => viewRef.current?.goToFraction(f)}
        />
      )}

      {/* Book container */}
      <div
        ref={containerRef}
        className="w-full h-full"
        style={{ paddingTop: topOffset, paddingBottom: bottomOffset }}
      />

      {/* Click zones — positioned over the book margins, not the text */}
      {showClickZones && (
        <>
          <button
            className="absolute z-20 flex items-center justify-center group cursor-pointer select-none
                       bg-transparent border-none outline-none"
            style={{ left: 0, top: topOffset, bottom: bottomOffset, width: zoneWidth }}
            onClick={viewSettings.swapClickArea ? handleNextSection : handlePrevSection}
            aria-label="Предыдущая страница"
          >
            <MdArrowBack
              size={18}
              className="opacity-0 group-hover:opacity-40 transition-opacity duration-200 text-base-content"
            />
          </button>

          <button
            className="absolute z-20 flex items-center justify-center group cursor-pointer select-none
                       bg-transparent border-none outline-none"
            style={{ right: 0, top: topOffset, bottom: bottomOffset, width: zoneWidth }}
            onClick={viewSettings.swapClickArea ? handlePrevSection : handleNextSection}
            aria-label="Следующая страница"
          >
            <MdArrowForward
              size={18}
              className="opacity-0 group-hover:opacity-40 transition-opacity duration-200 text-base-content"
            />
          </button>
        </>
      )}

      {/* Loading overlay */}
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center bg-base-200 z-20">
          <div className="text-center">
            <span className="loading loading-spinner loading-lg"></span>
            <p className="mt-4 text-base-content/70">Загрузка...</p>
          </div>
        </div>
      )}

      {/* Error overlay */}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-base-200 z-20">
          <div className="text-center text-error">
            <p className="text-lg font-semibold">Ошибка</p>
            <p className="text-sm">{error}</p>
          </div>
        </div>
      )}

      <TOCSidebar
        bookId={book.id!}
        sections={sections}
        currentSectionIndex={currentSectionIndex}
        currentTocHref={currentTocHref}
        onSectionSelect={(section) => {
          if (section.href) {
            viewRef.current?.goTo(section.href);
          } else {
            viewRef.current?.goTo(section.index);
          }
        }}
        isOpen={tocOpen}
        onClose={() => setTocOpen(false)}
      />

      <SettingsDialog
        viewRef={viewRef}
        isOpen={isSettingsDialogOpen}
        onClose={closeSettingsDialog}
      />

      {/* Next section button — scroll mode, at the end of content */}
      {viewSettings.scrolled && atScrollEnd && (
        <button
          className="fixed bottom-4 right-4 z-50 btn btn-primary btn-circle shadow-lg"
          onClick={handleNextSection}
          title="Следующая страница"
        >
          <MdSkipNext size={24} />
        </button>
      )}
    </div>
  );
}
