import { create } from 'zustand';
import { Library } from '@/types/library';
import { fetchLibrariesList } from '@/libs/librariesApi';

interface LibrariesState {
  libraries: Library[];
  loading: boolean;
  loaded: boolean;
  pendingSlug: string | null;
  hydrateLibraries: (libraries: Library[]) => void;
  fetchLibraries: () => Promise<Library[]>;
  getBySlug: (slug: string) => Library | undefined;
  beginNavigation: (slug: string) => void;
  finishNavigation: (slug?: string) => void;
  invalidate: () => void;
}

export const useLibrariesStore = create<LibrariesState>((set, get) => ({
  libraries: [],
  loading: false,
  loaded: false,
  pendingSlug: null,

  hydrateLibraries: (libraries) => {
    set({ libraries, loaded: true, loading: false });
  },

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
      const libraries = await fetchLibrariesList();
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

  beginNavigation: (slug) => {
    set({ pendingSlug: slug });
  },

  finishNavigation: (slug) => {
    set((state) => {
      if (slug && state.pendingSlug !== slug) return state;
      return { pendingSlug: null };
    });
  },

  invalidate: () => {
    set({ loaded: false, libraries: [] });
  },
}));
