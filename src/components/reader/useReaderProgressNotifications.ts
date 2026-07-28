import { useCallback, useEffect, useRef, useState } from 'react';
import { saveOfflineProgress } from '@/offline/offlineBookStore';
import type { BookMaterial } from '@/types';

export interface ReaderProgress {
  cfi: string;
  fraction: number;
  sectionId: number;
}

const SAVE_DEBOUNCE_MS = 750;

function normalizeReaderProgress(progress: ReaderProgress): ReaderProgress | null {
  if (!progress || typeof progress.cfi !== 'string' || progress.cfi.length === 0) return null;
  if (!Number.isFinite(progress.fraction) || !Number.isFinite(progress.sectionId)) return null;
  return {
    cfi: progress.cfi,
    fraction: Math.min(1, Math.max(0, progress.fraction)),
    sectionId: Math.max(0, Math.trunc(progress.sectionId)),
  };
}

function progressFingerprint(progress: ReaderProgress): string {
  return `${progress.cfi}\u0000${progress.sectionId}\u0000${progress.fraction.toFixed(6)}`;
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
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const materialsRef = useRef<BookMaterial[]>(materials);
  const dismissedRef = useRef<Set<number>>(new Set());
  const isReadyRef = useRef(false);
  const prevFractionRef = useRef<number | null>(null);
  const latestProgressRef = useRef<ReaderProgress | null>(null);
  const pendingProgressRef = useRef<ReaderProgress | null>(null);
  const lastObservedFingerprintRef = useRef<string | null>(null);
  const lastSavedFingerprintRef = useRef<string | null>(null);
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
    latestProgressRef.current = null;
    pendingProgressRef.current = null;
    lastObservedFingerprintRef.current = null;
    lastSavedFingerprintRef.current = null;

    return () => {
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
      const pending = pendingProgressRef.current;
      if (pending) {
        void saveOfflineProgress(bookId, {
          cfi: pending.cfi,
          locationCfi: pending.cfi,
          fraction: pending.fraction,
          sectionId: pending.sectionId,
          sectionIndex: pending.sectionId,
        });
      }
    };
  }, [bookId]);

  const markReady = useCallback(() => {
    isReadyRef.current = true;
    const current = latestProgressRef.current;
    prevFractionRef.current = current?.fraction ?? null;
    lastObservedFingerprintRef.current = current ? progressFingerprint(current) : null;
  }, []);

  const persistPendingProgress = useCallback(async () => {
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = null;
    const progress = pendingProgressRef.current;
    if (!progress) return;

    const fingerprint = progressFingerprint(progress);
    if (fingerprint === lastSavedFingerprintRef.current) {
      pendingProgressRef.current = null;
      return;
    }

    pendingProgressRef.current = null;
    try {
      await saveOfflineProgress(bookId, {
        cfi: progress.cfi,
        locationCfi: progress.cfi,
        fraction: progress.fraction,
        sectionId: progress.sectionId,
        sectionIndex: progress.sectionId,
      });
      lastSavedFingerprintRef.current = fingerprint;
    } catch (error) {
      // Preserve a failed local write unless a newer reader event is already
      // waiting. Network failures do not reach this branch: the durable local
      // outbox remains dirty and retries them separately.
      pendingProgressRef.current ??= progress;
      console.error('Failed to save reader progress locally:', error);
    }
  }, [bookId]);

  useEffect(() => {
    const saveWhenHidden = () => {
      if (document.visibilityState === 'hidden') void persistPendingProgress();
    };
    document.addEventListener('visibilitychange', saveWhenHidden);
    return () => document.removeEventListener('visibilitychange', saveWhenHidden);
  }, [persistPendingProgress]);

  const handleProgress = useCallback((rawProgress: ReaderProgress) => {
    const progress = normalizeReaderProgress(rawProgress);
    if (!progress) return;
    latestProgressRef.current = progress;

    // Viewers emit the restored position while opening. It is navigation, not
    // a user reading event, and must never overwrite an existing position with
    // page zero before the reader reports itself ready.
    if (!isReadyRef.current) return;

    const fingerprint = progressFingerprint(progress);
    if (fingerprint === lastObservedFingerprintRef.current) return;
    lastObservedFingerprintRef.current = fingerprint;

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

    pendingProgressRef.current = progress;
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(() => {
      void persistPendingProgress();
    }, SAVE_DEBOUNCE_MS);
  }, [bookId, persistPendingProgress]);

  return {
    activeNotifications,
    handleProgress,
    markReady,
  };
}
