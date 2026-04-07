import { create } from 'zustand';
import { ReadingListStatus } from '@/types';

interface ReadingListState {
  // bookId → status
  statusMap: Map<number, ReadingListStatus>;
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
  // Сбросить (при логауте)
  reset: () => void;
}

export const useReadingListStore = create<ReadingListState>((set, get) => ({
  statusMap: new Map(),
  loaded: false,
  loading: false,

  ensureLoaded: async () => {
    const { loaded, loading } = get();
    if (loaded || loading) return;
    set({ loading: true });
    try {
      // Получаем все закладки без пагинации (limit=9999)
      const res = await fetch('/api/reading-list?limit=9999');
      if (!res.ok) throw new Error('Failed to load reading list');
      const data = await res.json();
      const map = new Map<number, ReadingListStatus>();
      for (const book of data.books ?? []) {
        if (book.id && book.readingListStatus) {
          map.set(book.id, book.readingListStatus);
        }
      }
      set({ statusMap: map, loaded: true, loading: false });
    } catch {
      set({ loading: false });
    }
  },

  refreshBook: async (bookId) => {
    try {
      const res = await fetch(`/api/reading-list/${bookId}`);
      if (!res.ok) return;
      const data = await res.json();
      const map = new Map(get().statusMap);
      if (data.status) {
        map.set(bookId, data.status as ReadingListStatus);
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
      const res = await fetch('/api/reading-list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookId, status }),
      });
      if (!res.ok) throw new Error('Failed to set status');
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
      const res = await fetch(`/api/reading-list/${bookId}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to remove');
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

  reset: () => set({ statusMap: new Map(), loaded: false, loading: false }),
}));
