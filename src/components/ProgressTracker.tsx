'use client';

import { useEffect, useState, useCallback } from 'react';
import { debounce } from '@/utils/sectionCache';

interface ProgressTrackerProps {
  bookId: number;
  currentSectionIndex?: number;
  fraction?: number;
  locationCfi?: string;
  scrollPosition?: number;
  autoSave?: boolean;
  onSave?: (progress: ReadingProgressData) => void;
}

interface ReadingProgressData {
  cfi?: string;
  locationCfi?: string; // API returns this field name
  sectionId?: number;
  sectionIndex?: number;
  sectionHref?: string;
  fraction?: number;
  scrollPosition?: number;
  isCompleted?: boolean;
}

/**
 * Компонент для отслеживания и сохранения прогресса чтения
 */
export default function ProgressTracker({
  bookId,
  currentSectionIndex = 0,
  fraction = 0,
  locationCfi,
  scrollPosition = 0,
  autoSave = true,
  onSave,
}: ProgressTrackerProps) {
  const [isSaving, setIsSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<Date | null>(null);
  const [progress, setProgress] = useState<ReadingProgressData>({
    sectionIndex: currentSectionIndex,
    fraction,
    locationCfi,
    scrollPosition,
  });

  /**
   * Сохранение прогресса на сервер
   */
  const saveProgress = useCallback(
    debounce(async (progressData: ReadingProgressData) => {
      if (!autoSave) return;
      
      setIsSaving(true);
      try {
        const res = await fetch(`/api/books/${bookId}/progress`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(progressData),
        });

        if (!res.ok) throw new Error('Failed to save progress');

        setLastSaved(new Date());
        onSave?.(progressData);
      } catch (error) {
        console.error('Error saving progress:', error);
      } finally {
        setIsSaving(false);
      }
    }, 500), // 500ms debounce
    [bookId, autoSave, onSave]
  );

  /**
   * Обновление прогресса
   */
  const updateProgress = useCallback((newProgress: Partial<ReadingProgressData>) => {
    const updated = { ...progress, ...newProgress };
    setProgress(updated);
    saveProgress(updated);
  }, [progress, saveProgress]);

  /**
   * Обновление при изменении пропсов
   */
  useEffect(() => {
    updateProgress({
      sectionIndex: currentSectionIndex,
      fraction,
      locationCfi,
      scrollPosition,
    });
  }, [currentSectionIndex, fraction, locationCfi, scrollPosition]);

  /**
   * Сохранение при закрытии страницы
   */
  useEffect(() => {
    const handleBeforeUnload = () => {
      // Синхронное сохранение перед закрытием
      navigator.sendBeacon(
        `/api/books/${bookId}/progress`,
        JSON.stringify(progress)
      );
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [bookId, progress]);

  /**
   * Периодическое сохранение (каждые 30 секунд)
   */
  useEffect(() => {
    if (!autoSave) return;

    const interval = setInterval(() => {
      saveProgress(progress);
    }, 30000);

    return () => clearInterval(interval);
  }, [autoSave, progress, saveProgress]);

  return null; // Компонент не рендерит ничего, только логика
}

/**
 * Хук для использования прогресса в компонентах
 */
export function useProgressTracker(bookId: number) {
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState<ReadingProgressData | null>(null);

  /**
   * Загрузка прогресса
   */
  const loadProgress = useCallback(async () => {
    try {
      const res = await fetch(`/api/books/${bookId}/progress`, {
        credentials: 'include',
      });
      if (res.ok) {
        const data = await res.json();
        setProgress(data.progress);
        console.log('[useProgressTracker] Loaded progress:', data.progress);
      }
    } catch (error) {
      console.error('Error loading progress:', error);
    } finally {
      setLoading(false);
    }
  }, [bookId]);

  /**
   * Сохранение прогресса
   */
  const saveProgress = useCallback(async (progressData: ReadingProgressData) => {
    try {
      const res = await fetch(`/api/books/${bookId}/progress`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(progressData),
      });

      if (!res.ok) throw new Error('Failed to save progress');
    } catch (error) {
      console.error('Error saving progress:', error);
    }
  }, [bookId]);

  useEffect(() => {
    loadProgress();
  }, [loadProgress]);

  return {
    loading,
    progress,
    loadProgress,
    saveProgress,
  };
}

/**
 * Компонент для отображения прогресса чтения
 */
export function ProgressDisplay({
  fraction = 0,
  currentSectionIndex = 0,
  totalSections = 0,
  isCompleted = false,
}: {
  fraction?: number;
  currentSectionIndex?: number;
  totalSections?: number;
  isCompleted?: boolean;
}) {
  const percentage = Math.round((fraction || (currentSectionIndex + 1) / totalSections) * 100);

  return (
    <div className="flex items-center gap-3">
      <div className="flex-1">
        <progress 
          className="progress progress-primary w-full" 
          value={percentage} 
          max={100}
        />
      </div>
      <span className="text-sm font-semibold min-w-[4rem] text-right">
        {isCompleted ? '✓ Прочитано' : `${percentage}%`}
      </span>
    </div>
  );
}

/**
 * Компонент для отображения статистики чтения
 */
export function ReadingStats({
  currentSection,
  totalSections,
  lastReadAt,
}: {
  currentSection: number;
  totalSections: number;
  lastReadAt?: Date;
}) {
  const remaining = totalSections - currentSection - 1;
  
  return (
    <div className="stats shadow">
      <div className="stat">
        <div className="stat-title">Прочитано</div>
        <div className="stat-value text-primary">{currentSection + 1}/{totalSections}</div>
        <div className="stat-desc">глав</div>
      </div>
      
      <div className="stat">
        <div className="stat-title">Осталось</div>
        <div className="stat-value text-secondary">{remaining}</div>
        <div className="stat-desc">глав</div>
      </div>
      
      {lastReadAt && (
        <div className="stat">
          <div className="stat-title">Последнее чтение</div>
          <div className="stat-value text-accent text-xs">
            {lastReadAt.toLocaleDateString()}
          </div>
          <div className="stat-desc">
            {lastReadAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </div>
        </div>
      )}
    </div>
  );
}
