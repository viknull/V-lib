'use client';

import { useEffect, useState, useCallback } from 'react';
import { resolveReadingProgress } from '@/offline/bookAssetResolver';
import type { OfflineProgressInput } from '@/offline/types';

export type ReadingProgressData = OfflineProgressInput;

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
      const progress = await resolveReadingProgress(bookId);
      setProgress(progress);
    } catch (error) {
      console.error('Error loading progress:', error);
    } finally {
      setLoading(false);
    }
  }, [bookId]);

  useEffect(() => {
    void loadProgress();
  }, [loadProgress]);

  return {
    loading,
    progress,
    loadProgress,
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
  const normalizedFraction = Number.isFinite(fraction) && fraction > 0
    ? fraction
    : totalSections > 0
      ? (currentSectionIndex + 1) / totalSections
      : 0;
  const percentage = Math.round(Math.min(1, Math.max(0, normalizedFraction)) * 100);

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
  const remaining = Math.max(0, totalSections - currentSection - 1);
  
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
