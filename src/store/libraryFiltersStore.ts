import { create } from 'zustand';

interface GenreGroup {
  group: string;
  genres: string[];
}

interface LibraryFiltersState {
  selectedGenres: string[];
  selectedAuthors: string[];
  selectedSeries: string[];
  selectedTags: string[];
  availableGenres: string[];
  genreGroups: GenreGroup[];
  authorCount: number;
  seriesCount: number;
  tagCount: number;
  metadataLibraryId: number | null;
  filterVersion: number; // инкрементируется при изменении фильтров — триггер для loadBooks
  setSelectedGenres: (v: string[]) => void;
  setSelectedAuthors: (v: string[]) => void;
  setSelectedSeries: (v: string[]) => void;
  setSelectedTags: (v: string[]) => void;
  setAllFilters: (genres: string[], authors: string[], series: string[], tags: string[]) => void;
  hydrateFilters: (genres: string[], authors: string[], series: string[], tags: string[]) => void;
  setFiltersMeta: (genres: string[], genreGroups: GenreGroup[], authorCount: number, seriesCount: number, tagCount: number, libraryId?: number) => void;
  clearAll: () => void;
  resetFilters: () => void;
}

export const useLibraryFiltersStore = create<LibraryFiltersState>((set) => ({
  selectedGenres: [],
  selectedAuthors: [],
  selectedSeries: [],
  selectedTags: [],
  availableGenres: [],
  genreGroups: [],
  authorCount: 0,
  seriesCount: 0,
  tagCount: 0,
  metadataLibraryId: null,
  filterVersion: 0,
  setSelectedGenres: (v) => set((s) => ({ selectedGenres: v, filterVersion: s.filterVersion + 1 })),
  setSelectedAuthors: (v) => set((s) => ({ selectedAuthors: v, filterVersion: s.filterVersion + 1 })),
  setSelectedSeries: (v) => set((s) => ({ selectedSeries: v, filterVersion: s.filterVersion + 1 })),
  setSelectedTags: (v) => set((s) => ({ selectedTags: v, filterVersion: s.filterVersion + 1 })),
  setAllFilters: (genres, authors, series, tags) =>
    set((s) => ({ selectedGenres: genres, selectedAuthors: authors, selectedSeries: series, selectedTags: tags, filterVersion: s.filterVersion + 1 })),
  hydrateFilters: (genres, authors, series, tags) =>
    set({ selectedGenres: genres, selectedAuthors: authors, selectedSeries: series, selectedTags: tags }),
  setFiltersMeta: (genres, genreGroups, authorCount, seriesCount, tagCount, libraryId) =>
    set({ availableGenres: genres, genreGroups, authorCount, seriesCount, tagCount, metadataLibraryId: libraryId ?? null }),
  clearAll: () =>
    set((s) => ({ selectedGenres: [], selectedAuthors: [], selectedSeries: [], selectedTags: [], filterVersion: s.filterVersion + 1 })),
  // Сбрасывает фильтры без инкремента filterVersion — для переключения библиотеки,
  // чтобы не триггерить URL-синхронизацию старой страницы
  resetFilters: () =>
    set({ selectedGenres: [], selectedAuthors: [], selectedSeries: [], selectedTags: [] }),
}));
