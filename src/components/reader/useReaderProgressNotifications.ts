import { useCallback, useEffect, useRef, useState } from 'react';
import { saveOfflineProgress } from '@/offline/offlineBookStore';
import type { BookMaterial } from '@/types';

export interface ReaderProgress {
  cfi: string;
  fraction: number;
  sectionId: number;
}

function materialMatchesProgress(material: BookMaterial, progress: ReaderProgress): boolean {
  if (material.progressPercent != null) {
    return progress.fraction >= material.progressPercent && progress.fraction <= material.progressPercent + 0.01;
  }

  if (material.sectionIndex != null) {
    return material.sectionIndex === progress.sectionId;
  }

  if (material.locationCfi != null) {
    return material.locationCfi === progress.cfi;
  }

  return false;
}

export function useReaderProgressNotifications(bookId: number, materials: BookMaterial[]) {
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const materialsRef = useRef<BookMaterial[]>(materials);
  const dismissedRef = useRef<Set<number>>(new Set());
  const isReadyRef = useRef(false);
  const prevFractionRef = useRef<number | null>(null);
  const [activeNotificationsState, setActiveNotificationsState] = useState<{
    bookId: number;
    items: BookMaterial[];
  }>({ bookId, items: [] });

  const activeNotifications = activeNotificationsState.bookId === bookId
    ? activeNotificationsState.items
    : [];

  useEffect(() => {
    materialsRef.current = materials;
  }, [materials]);

  useEffect(() => {
    isReadyRef.current = false;
    prevFractionRef.current = null;
    dismissedRef.current = new Set();

    return () => {
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    };
  }, [bookId]);

  const markReady = useCallback(() => {
    isReadyRef.current = true;
  }, []);

  const handleProgress = useCallback(async (progress: ReaderProgress) => {
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }

    if (isReadyRef.current) {
      const prev = prevFractionRef.current;
      prevFractionRef.current = progress.fraction;

      if (prev !== null) {
        const triggered: BookMaterial[] = [];
        for (const material of materialsRef.current) {
          if (dismissedRef.current.has(material.id)) continue;
          if (materialMatchesProgress(material, progress)) triggered.push(material);
        }

        triggered.forEach((material) => {
          if (material.locationCfi != null) dismissedRef.current.add(material.id);
        });

        setActiveNotificationsState((current) => {
          const currentItems = current.bookId === bookId ? current.items : [];
          const kept = currentItems.filter((material) => materialMatchesProgress(material, progress));
          if (triggered.length === 0) return { bookId, items: kept };

          const existingIds = new Set(kept.map((material) => material.id));
          return {
            bookId,
            items: [...kept, ...triggered.filter((material) => !existingIds.has(material.id))],
          };
        });
      }
    }

    saveTimeoutRef.current = setTimeout(async () => {
      try {
        await saveOfflineProgress(bookId, {
          cfi: progress.cfi,
          locationCfi: progress.cfi,
          fraction: progress.fraction,
          sectionId: progress.sectionId,
          sectionIndex: progress.sectionId,
        });
      } catch (err) {
        console.error('Failed to save progress:', err);
      }
    }, 1000);
  }, [bookId]);

  return {
    activeNotifications,
    handleProgress,
    markReady,
  };
}
