'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { Book, BookMaterial } from '@/types';
import { usePageTitle } from '@/hooks/usePageTitle';
import FoliateViewer from '@/components/FoliateViewer';
import PdfViewer from '@/components/reader/PdfViewer';
import DjvuViewer from '@/components/reader/DjvuViewer';
import MaterialFloatButton from '@/components/reader/MaterialFloatButton';
import { MdArrowBack } from 'react-icons/md';

export default function ReaderPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const [book, setBook] = useState<Book | null>(null);
  usePageTitle(book?.title ?? null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const materialsRef = useRef<BookMaterial[]>([]);
  const [allMaterials, setAllMaterials] = useState<BookMaterial[]>([]);
  const dismissedRef = useRef<Set<number>>(new Set());
  // true после onLoad — до этого прогресс-ивенты это начальная навигация, материалы не проверяем
  const isReadyRef   = useRef(false);
  const [activeNotifications, setActiveNotifications] = useState<BookMaterial[]>([]);
  const prevFractionRef = useRef<number | null>(null);

  useEffect(() => {
    // Сброс при смене книги
    isReadyRef.current = false;
    prevFractionRef.current = null;
    dismissedRef.current = new Set();
    setActiveNotifications([]);
    loadBook();
    loadMaterials();
  }, [params.id]);

  const loadBook = async () => {
    try {
      const res = await fetch(`/api/books/${params.id}`);
      if (!res.ok) throw new Error('Book not found');
      const data = await res.json();
      setBook(data.book);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load book');
    } finally {
      setLoading(false);
    }
  };

  const loadMaterials = async () => {
    try {
      const res = await fetch(`/api/books/${params.id}/materials`);
      if (res.ok) {
        const data = await res.json();
        materialsRef.current = data.materials ?? [];
        setAllMaterials(data.materials ?? []);
      }
    } catch {
      // non-critical
    }
  };

  const handleBack = () => {
    router.back();
  };

  // Debounced сохранение прогресса (ждем 1 секунду после последнего изменения)
  const handleProgress = useCallback(async (progress: { cfi: string; fraction: number; sectionId: number }) => {
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }

    // Пока книга не закончила начальную навигацию — не трогаем материалы
    if (isReadyRef.current) {
      const prev = prevFractionRef.current;
      const curr = progress.fraction;
      prevFractionRef.current = curr;

      if (prev !== null) {
        // ── Новые материалы ───────────────────────────────────────────────────
        const triggered: BookMaterial[] = [];
        for (const m of materialsRef.current) {
          if (dismissedRef.current.has(m.id)) continue;
          let match = false;
          if (m.progressPercent != null) {
            // Диапазон [progressPercent, progressPercent + 0.01] — работает в обе стороны
            match = curr >= m.progressPercent && curr <= m.progressPercent + 0.01;
          } else if (m.sectionIndex != null) {
            match = m.sectionIndex === progress.sectionId;
          } else if (m.locationCfi != null) {
            match = m.locationCfi === progress.cfi;
          }
          if (match) triggered.push(m);
        }
        // В dismissed добавляем только locationCfi — точечные, показываем раз за сессию.
        // sectionIndex и progressPercent диапазонные — показываем при каждом входе, cleanup убирает при уходе.
        triggered.forEach((m) => { if (m.locationCfi != null) dismissedRef.current.add(m.id); });

        // ── Очистка активных по типу привязки ────────────────────────────────
        // sectionIndex:    убирать когда ушли с секции
        // locationCfi:     убирать когда ушли с этой позиции
        // progressPercent: убирать когда вышли за диапазон [p, p+0.01]
        setActiveNotifications((cur) => {
          const kept = cur.filter((m) => {
            if (m.sectionIndex != null)    return m.sectionIndex === progress.sectionId;
            if (m.locationCfi != null)     return m.locationCfi === progress.cfi;
            if (m.progressPercent != null) return curr >= m.progressPercent && curr <= m.progressPercent + 0.01;
            return false;
          });
          if (triggered.length === 0) return kept;
          const existingIds = new Set(kept.map((m) => m.id));
          return [...kept, ...triggered.filter((m) => !existingIds.has(m.id))];
        });
      }
    }

    saveTimeoutRef.current = setTimeout(async () => {
      try {
        await fetch(`/api/books/${params.id}/progress`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cfi: progress.cfi,
            fraction: progress.fraction,
            sectionId: progress.sectionId,
            sectionIndex: progress.sectionId,
          }),
        });
        console.log('[ReaderPage] Progress saved:', progress);
      } catch (err) {
        console.error('Failed to save progress:', err);
      }
    }, 1000);
  }, [params.id]);

  if (loading) {
    return (
      <div className="h-screen flex items-center justify-center">
        <span className="loading loading-spinner loading-lg"></span>
      </div>
    );
  }

  if (error || !book) {
    return (
      <div className="h-screen flex items-center justify-center">
        <div className="text-center">
          <p className="text-error mb-4">{error || 'Book not found'}</p>
          <button className="btn btn-primary" onClick={handleBack}>
            <MdArrowBack className="mr-2" />
            Back to Library
          </button>
        </div>
      </div>
    );
  }

  const isPdf  = book.primaryFormat === 'PDF';
  const isDjvu = book.primaryFormat === 'DJVU';

  return (
    <div className="h-screen bg-base-200 relative">
      {isDjvu ? (
        <DjvuViewer
          book={book}
          onProgress={handleProgress}
          onLoad={() => { isReadyRef.current = true; }}
        />
      ) : isPdf ? (
        <PdfViewer
          book={book}
          onProgress={handleProgress}
          onLoad={() => { isReadyRef.current = true; }}
        />
      ) : (
        <FoliateViewer
          book={book}
          onProgress={handleProgress}
          onLoad={() => { isReadyRef.current = true; }}
        />
      )}
      <MaterialFloatButton
        materials={activeNotifications}
        allMaterials={allMaterials}
        bookId={Number(params.id)}
      />
    </div>
  );
}
