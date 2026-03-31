'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { Book, BookMaterial } from '@/types';
import FoliateViewer from '@/components/FoliateViewer';
import PdfViewer from '@/components/reader/PdfViewer';
import DjvuViewer from '@/components/reader/DjvuViewer';
import MaterialNotification from '@/components/reader/MaterialNotification';
import { MdArrowBack } from 'react-icons/md';

const DISMISSED_KEY = (bookId: string) => `dismissed_materials_${bookId}`;

export default function ReaderPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const [book, setBook] = useState<Book | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const materialsRef = useRef<BookMaterial[]>([]);
  const [activeNotifications, setActiveNotifications] = useState<BookMaterial[]>([]);
  // null = первый ивент (инициализация без показа уведомлений)
  const prevFractionRef = useRef<number | null>(null);

  useEffect(() => {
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

    // Check materials for notifications
    const prev = prevFractionRef.current;
    const curr = progress.fraction;
    prevFractionRef.current = curr;

    // Первый ивент — только инициализируем позицию, ничего не показываем.
    // Это предотвращает ретроактивный показ материалов при возврате к книге.
    if (prev !== null) {
      const dismissed = new Set<number>(
        JSON.parse(sessionStorage.getItem(DISMISSED_KEY(params.id)) ?? '[]')
      );
      const triggered: BookMaterial[] = [];

      for (const m of materialsRef.current) {
        if (dismissed.has(m.id)) continue;
        let match = false;

        if (m.progressPercent != null) {
          if (curr > prev) {
            // Движение вперёд: показать если точка привязки попала в пройденный отрезок (prev, curr]
            match = m.progressPercent > prev && m.progressPercent <= curr;
          }
          // При движении назад — не показываем (пользователь листает обратно)
        } else if (m.sectionIndex != null) {
          match = m.sectionIndex === progress.sectionId;
        } else if (m.locationCfi != null) {
          match = m.locationCfi === progress.cfi;
        }

        if (match) triggered.push(m);
      }

      if (triggered.length > 0) {
        const newDismissed = [...dismissed, ...triggered.map((m) => m.id)];
        sessionStorage.setItem(DISMISSED_KEY(params.id), JSON.stringify(newDismissed));
        setActiveNotifications((prev) => {
          const existingIds = new Set(prev.map((m) => m.id));
          return [...prev, ...triggered.filter((m) => !existingIds.has(m.id))];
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
          onLoad={() => console.log('DjVu loaded')}
        />
      ) : isPdf ? (
        <PdfViewer
          book={book}
          onProgress={handleProgress}
          onLoad={() => console.log('PDF loaded')}
        />
      ) : (
        <FoliateViewer
          book={book}
          onProgress={handleProgress}
          onLoad={() => console.log('Book loaded')}
        />
      )}
      {/* Material notifications */}
      {activeNotifications.length > 0 && (
        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex flex-col gap-2 z-50 pointer-events-auto">
          {activeNotifications.map((m) => (
            <MaterialNotification
              key={m.id}
              material={m}
              bookId={Number(params.id)}
              onDismiss={() => setActiveNotifications((prev) => prev.filter((x) => x.id !== m.id))}
            />
          ))}
        </div>
      )}
    </div>
  );
}
