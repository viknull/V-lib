import { create } from 'zustand';
import { ReadingListStatus } from '@/types';
import {
  deleteReadingListStatus,
  fetchReadingList,
  fetchReadingListStatus,
  saveReadingListStatus,
} from '@/libs/readingListApi';
import { isBookSavedOffline, removeBookOffline, saveBookOffline } from '@/offline/offlineBookStore';

export type OfflineSaveStatus = 'idle' | 'saving' | 'saved' | 'error';

interface ReadingListState {
  // bookId → status
  statusMap: Map<number, ReadingListStatus>;
  offlineStatusMap: Map<number, OfflineSaveStatus>;
  loaded: boolean;
  loading: boolean;
  // Загрузить все закладки пользователя (вызывать один раз при монтировании)
  ensureLoaded: () => Promise<void>;
  // Свежо получить статус одной книги с сервера и обновить store
  refreshBook: (bookId: number) => Promise<void>;
  // Добавить/обновить статус (оптимистично + отправить на сервер)
  setStatus: (bookId: number, status: ReadingListStatus) => Promise<void>;
  // Удалить из закладок
  removeStatus: (bookId: number) => Promise<void>;
  getStatus: (bookId: number) => ReadingListStatus | undefined;
  getOfflineStatus: (bookId: number) => OfflineSaveStatus;
  refreshOfflineStatus: (bookId: number) => Promise<void>;
  // Сбросить (при логауте)
  reset: () => void;
}

export const useReadingListStore = create<ReadingListState>((set, get) => ({
  statusMap: new Map(),
  offlineStatusMap: new Map(),
  loaded: false,
  loading: false,

  ensureLoaded: async () => {
    const { loaded, loading } = get();
    if (loaded || loading) return;
    set({ loading: true });
    try {
      // Получаем все закладки без пагинации (limit=9999)
      const data = await fetchReadingList({ limit: 9999 });
      const map = new Map<number, ReadingListStatus>();
      const offlineMap = new Map<number, OfflineSaveStatus>(get().offlineStatusMap);
      for (const book of data.books ?? []) {
        const id = book.id;
        if (id && book.readingListStatus) {
          map.set(id, book.readingListStatus);
          isBookSavedOffline(id)
            .then((saved) => {
              const next = new Map(get().offlineStatusMap);
              next.set(id, saved ? 'saved' : 'idle');
              set({ offlineStatusMap: next });
            })
            .catch(() => {});
        }
      }
      set({ statusMap: map, offlineStatusMap: offlineMap, loaded: true, loading: false });
    } catch {
      set({ loading: false });
    }
  },

  refreshBook: async (bookId) => {
    try {
      const status = await fetchReadingListStatus(bookId);
      const map = new Map(get().statusMap);
      if (status) {
        map.set(bookId, status);
      } else {
        map.delete(bookId);
      }
      set({ statusMap: map });
    } catch {}
  },

  setStatus: async (bookId, status) => {
    // Оптимистичное обновление
    const prev = new Map(get().statusMap);
    prev.set(bookId, status);
    set({ statusMap: prev });

    try {
      await saveReadingListStatus(bookId, status);
      if (status === 'not_interested') {
        const next = new Map(get().offlineStatusMap);
        next.set(bookId, 'idle');
        set({ offlineStatusMap: next });
        removeBookOffline(bookId).catch((error) => {
          console.warn('[offline] failed to remove ignored book:', error);
        });
      } else {
        const next = new Map(get().offlineStatusMap);
        next.set(bookId, 'saving');
        set({ offlineStatusMap: next });
        saveBookOffline(bookId)
          .then(() => {
            const done = new Map(get().offlineStatusMap);
            done.set(bookId, 'saved');
            set({ offlineStatusMap: done });
          })
          .catch((error) => {
            const failed = new Map(get().offlineStatusMap);
            failed.set(bookId, 'error');
            set({ offlineStatusMap: failed });
            console.warn('[offline] failed to save bookmarked book:', error);
          });
      }
    } catch {
      // Откат
      const rollback = new Map(get().statusMap);
      rollback.delete(bookId);
      set({ statusMap: rollback });
    }
  },

  removeStatus: async (bookId) => {
    const prevStatus = get().statusMap.get(bookId);
    // Оптимистичное удаление
    const prev = new Map(get().statusMap);
    prev.delete(bookId);
    set({ statusMap: prev });

    try {
      await deleteReadingListStatus(bookId);
      const next = new Map(get().offlineStatusMap);
      next.delete(bookId);
      set({ offlineStatusMap: next });
      removeBookOffline(bookId).catch((error) => {
        console.warn('[offline] failed to remove unbookmarked book:', error);
      });
    } catch {
      // Откат
      if (prevStatus !== undefined) {
        const rollback = new Map(get().statusMap);
        rollback.set(bookId, prevStatus);
        set({ statusMap: rollback });
      }
    }
  },

  getStatus: (bookId) => get().statusMap.get(bookId),
  getOfflineStatus: (bookId) => get().offlineStatusMap.get(bookId) ?? 'idle',

  refreshOfflineStatus: async (bookId) => {
    try {
      const saved = await isBookSavedOffline(bookId);
      const next = new Map(get().offlineStatusMap);
      next.set(bookId, saved ? 'saved' : 'idle');
      set({ offlineStatusMap: next });
    } catch {}
  },

  reset: () => set({ statusMap: new Map(), offlineStatusMap: new Map(), loaded: false, loading: false }),
}));
