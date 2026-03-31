import { create } from 'zustand';
import { Library } from '@/types/library';

interface LibrariesState {
  libraries: Library[];
  loading: boolean;
  loaded: boolean;
  fetchLibraries: () => Promise<Library[]>;
  getBySlug: (slug: string) => Library | undefined;
  invalidate: () => void;
}

export const useLibrariesStore = create<LibrariesState>((set, get) => ({
  libraries: [],
  loading: false,
  loaded: false,

  fetchLibraries: async () => {
    const state = get();
    // Если уже загружены — вернуть кеш
    if (state.loaded && state.libraries.length > 0) return state.libraries;
    // Если загрузка уже идёт — дождаться
    if (state.loading) {
      return new Promise<Library[]>((resolve) => {
        const unsub = useLibrariesStore.subscribe((s) => {
          if (!s.loading) { unsub(); resolve(s.libraries); }
        });
      });
    }

    set({ loading: true });
    try {
      const res = await fetch('/api/libraries');
      const data = await res.json();
      const libraries: Library[] = data.libraries || [];
      set({ libraries, loaded: true, loading: false });
      return libraries;
    } catch {
      set({ loading: false });
      return [];
    }
  },

  getBySlug: (slug: string) => {
    return get().libraries.find((l) => l.slug === slug);
  },

  invalidate: () => {
    set({ loaded: false, libraries: [] });
  },
}));
