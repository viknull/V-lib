'use client';

import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { MdFilterList, MdClear } from 'react-icons/md';

interface GenreGroup {
  group: string;
  genres: string[];
}

interface FilterPanelProps {
  selectedGenres: string[];
  selectedAuthors: string[];
  selectedSeries: string[];
  selectedTags: string[];
  onGenresChange: (genres: string[]) => void;
  onAuthorsChange: (authors: string[]) => void;
  onSeriesChange: (series: string[]) => void;
  onTagsChange: (tags: string[]) => void;
  availableGenres: string[];
  genreGroups: GenreGroup[];
  authorCount: number;
  seriesCount: number;
  tagCount: number;
  libraryId?: number;
}

export default function FilterPanel({
  selectedGenres,
  selectedAuthors,
  selectedSeries,
  selectedTags,
  onGenresChange,
  onAuthorsChange,
  onSeriesChange,
  onTagsChange,
  availableGenres,
  genreGroups,
  authorCount,
  seriesCount,
  tagCount,
  libraryId,
}: FilterPanelProps) {
  const [activeTab, setActiveTab] = useState<'genres' | 'authors' | 'series' | 'tags'>('genres');
  const [expandedMainGenres, setExpandedMainGenres] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [genreSearchQuery, setGenreSearchQuery] = useState('');

  // Server-side search results for authors/series/tags
  const [searchResults, setSearchResults] = useState<string[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Жанры, доступные в текущей библиотеке — как Set для быстрого поиска
  const availableGenresSet = useMemo(() => new Set(availableGenres), [availableGenres]);

  // Backend search for authors/series/tags
  const doSearch = useCallback((type: 'authors' | 'series' | 'tags', query: string) => {
    searchAbortRef.current?.abort();
    if (!query.trim()) {
      setSearchResults([]);
      setSearchLoading(false);
      return;
    }
    setSearchLoading(true);
    const controller = new AbortController();
    searchAbortRef.current = controller;
    const params = new URLSearchParams({ type, q: query });
    if (libraryId != null) params.set('libraryId', String(libraryId));
    fetch(`/api/library/filters/search?${params}`, { signal: controller.signal })
      .then(r => r.json())
      .then(data => {
        if (!controller.signal.aborted) {
          setSearchResults(data.items || []);
          setSearchLoading(false);
        }
      })
      .catch(e => {
        if ((e as Error).name !== 'AbortError') setSearchLoading(false);
      });
  }, [libraryId]);

  // Debounced search when query changes (for non-genre tabs)
  useEffect(() => {
    if (activeTab === 'genres') return;
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    searchTimerRef.current = setTimeout(() => {
      doSearch(activeTab, searchQuery);
    }, 300);
    return () => { if (searchTimerRef.current) clearTimeout(searchTimerRef.current); };
  }, [searchQuery, activeTab, doSearch]);

  // Clear search results when switching tabs
  useEffect(() => {
    setSearchQuery('');
    setGenreSearchQuery('');
    setSearchResults([]);
  }, [activeTab]);

  // Фильтрация жанров по поисковому запросу с сохранением иерархии
  const genreSearchResults = useMemo(() => {
    if (!genreSearchQuery.trim()) return null;
    const q = genreSearchQuery.toLowerCase();

    const matchingGroups: GenreGroup[] = [];
    for (const entry of genreGroups) {
      const groupMatches = entry.group.toLowerCase().includes(q);
      const matchingGenres = groupMatches
        ? entry.genres
        : entry.genres.filter(g => g.toLowerCase().includes(q));
      if (matchingGenres.length > 0) {
        matchingGroups.push({ group: entry.group, genres: matchingGenres });
      }
    }

    return matchingGroups;
  }, [genreSearchQuery, genreGroups]);

  const toggleGenre = (genreId: string) => {
    if (selectedGenres.includes(genreId)) {
      onGenresChange(selectedGenres.filter(g => g !== genreId));
    } else {
      onGenresChange([...selectedGenres, genreId]);
    }
  };

  // Выбрать/снять все жанры группы разом
  const toggleGroupGenres = (childIds: string[]) => {
    const allSelected = childIds.every(id => selectedGenres.includes(id));
    if (allSelected) {
      // Снять все
      const toRemove = new Set(childIds);
      onGenresChange(selectedGenres.filter(g => !toRemove.has(g)));
    } else {
      // Выбрать все недостающие
      const current = new Set(selectedGenres);
      const merged = [...selectedGenres];
      for (const id of childIds) {
        if (!current.has(id)) merged.push(id);
      }
      onGenresChange(merged);
    }
  };

  const toggleAuthor = (author: string) => {
    if (selectedAuthors.includes(author)) {
      onAuthorsChange(selectedAuthors.filter(a => a !== author));
    } else {
      onAuthorsChange([...selectedAuthors, author]);
    }
  };

  const toggleSeries = (series: string) => {
    if (selectedSeries.includes(series)) {
      onSeriesChange(selectedSeries.filter(s => s !== series));
    } else {
      onSeriesChange([...selectedSeries, series]);
    }
  };

  const toggleTag = (tag: string) => {
    if (selectedTags.includes(tag)) {
      onTagsChange(selectedTags.filter(t => t !== tag));
    } else {
      onTagsChange([...selectedTags, tag]);
    }
  };

  const clearAll = () => {
    onGenresChange([]);
    onAuthorsChange([]);
    onSeriesChange([]);
    onTagsChange([]);
  };

  const totalSelected = selectedGenres.length + selectedAuthors.length + selectedSeries.length + selectedTags.length;

  const toggleMainGenre = (genreId: string) => {
    const newExpanded = new Set(expandedMainGenres);
    if (newExpanded.has(genreId)) {
      newExpanded.delete(genreId);
    } else {
      newExpanded.add(genreId);
    }
    setExpandedMainGenres(newExpanded);
  };

  // Items to show in authors/series/tags tabs
  const displayItems = searchQuery.trim() ? searchResults : [];

  const tabs = [
    { id: 'genres', label: 'Жанры', count: availableGenres.length },
    { id: 'authors', label: 'Авторы', count: authorCount },
    { id: 'series', label: 'Серии', count: seriesCount },
    { id: 'tags', label: 'Теги', count: tagCount },
  ] as const;

  // Рендер группы жанров (группа → подкатегории)
  const renderGenreGroup = (entry: GenreGroup) => {
    const isExpanded = expandedMainGenres.has(entry.group);
    const allSelected = entry.genres.every(g => selectedGenres.includes(g));
    const someSelected = !allSelected && entry.genres.some(g => selectedGenres.includes(g));

    // Для групп с 1 жанром, где жанр = группа — показываем просто чекбокс
    if (entry.genres.length === 1 && entry.genres[0] === entry.group) {
      return (
        <label key={entry.group} className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            className="checkbox checkbox-sm"
            checked={selectedGenres.includes(entry.genres[0])}
            onChange={() => toggleGenre(entry.genres[0])}
          />
          <span className="text-sm font-medium">{entry.group}</span>
        </label>
      );
    }

    return (
      <div key={entry.group}>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 cursor-pointer flex-1">
            <input
              type="checkbox"
              className="checkbox checkbox-sm"
              checked={allSelected}
              ref={(el) => { if (el) el.indeterminate = someSelected; }}
              onChange={() => toggleGroupGenres(entry.genres)}
            />
            <span className="text-sm font-medium">{entry.group}</span>
            {someSelected && (
              <span className="text-xs text-primary">
                ({entry.genres.filter(g => selectedGenres.includes(g)).length})
              </span>
            )}
          </label>
          <button
            className="btn btn-ghost btn-xs"
            onClick={() => toggleMainGenre(entry.group)}
          >
            {isExpanded ? '▲' : '▼'}
          </button>
        </div>
        {isExpanded && (
          <div className="ml-6 mt-1 space-y-1">
            {entry.genres.map(genre => (
              <label key={genre} className="flex items-center gap-2 cursor-pointer text-sm">
                <input
                  type="checkbox"
                  className="checkbox checkbox-xs"
                  checked={selectedGenres.includes(genre)}
                  onChange={() => toggleGenre(genre)}
                />
                <span>{genre}</span>
              </label>
            ))}
          </div>
        )}
      </div>
    );
  };

  // Рендер дерева жанров (без поиска)
  const renderGenreTree = () => (
    <div className="space-y-2">
      {genreGroups.map(entry => renderGenreGroup(entry))}
    </div>
  );

  // Рендер результатов поиска жанров (с раскрытой иерархией)
  const renderGenreSearchResults = () => {
    if (!genreSearchResults || genreSearchResults.length === 0) {
      return <p className="text-sm text-base-content/50 text-center py-4">Ничего не найдено</p>;
    }

    return (
      <div className="space-y-2">
        {genreSearchResults.map(entry => (
          <div key={`search:${entry.group}`}>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 cursor-pointer flex-1">
                <input
                  type="checkbox"
                  className="checkbox checkbox-sm"
                  checked={entry.genres.every(g => selectedGenres.includes(g))}
                  ref={(el) => {
                    if (el) {
                      const all = entry.genres.every(g => selectedGenres.includes(g));
                      el.indeterminate = !all && entry.genres.some(g => selectedGenres.includes(g));
                    }
                  }}
                  onChange={() => toggleGroupGenres(entry.genres)}
                />
                <span className="text-sm font-medium">{entry.group}</span>
              </label>
            </div>
            <div className="ml-6 mt-1 space-y-1">
              {entry.genres.map(genre => (
                <label key={genre} className="flex items-center gap-2 cursor-pointer text-sm">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-xs"
                    checked={selectedGenres.includes(genre)}
                    onChange={() => toggleGenre(genre)}
                  />
                  <span>{genre}</span>
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="bg-base-100 rounded-lg shadow-md border border-base-200 h-full flex flex-col">
      {/* Заголовок */}
      <div className="flex items-center justify-between p-3 border-b border-base-200 shrink-0">
        <div className="flex items-center gap-2">
          <MdFilterList size={20} />
          <span className="font-semibold">Фильтры</span>
          {totalSelected > 0 && (
            <span className="badge badge-primary badge-sm">{totalSelected}</span>
          )}
        </div>
        {totalSelected > 0 && (
          <button className="btn btn-ghost btn-xs" onClick={clearAll} title="Очистить">
            <MdClear size={14} />
          </button>
        )}
      </div>

      {/* Табы */}
      <div className="flex border-b border-base-200 shrink-0">
        {tabs.map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex-1 py-2 text-xs font-medium transition-colors border-b-2 -mb-px ${
              activeTab === tab.id
                ? 'border-primary text-primary'
                : 'border-transparent text-base-content/60 hover:text-base-content hover:border-base-300'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Тело панели */}
      <div className="flex flex-col flex-1 overflow-hidden p-3 gap-2">
        {/* Поиск */}
        {activeTab === 'genres' && (
          <input
            type="search"
            placeholder="Поиск жанров..."
            className="input input-bordered input-sm w-full shrink-0"
            value={genreSearchQuery}
            onChange={(e) => setGenreSearchQuery(e.target.value)}
          />
        )}
        {activeTab !== 'genres' && (
          <input
            type="search"
            placeholder="Введите для поиска..."
            className="input input-bordered input-sm w-full shrink-0"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        )}

        {/* Выбранные фильтры */}
        {totalSelected > 0 && (
          <div className="flex flex-wrap gap-1 shrink-0">
            {selectedGenres.map(genre => (
              <span key={genre} className="badge badge-primary badge-sm gap-1 max-w-[140px]">
                <span className="truncate">{genre}</span>
                <button onClick={() => toggleGenre(genre)} className="hover:text-error flex-shrink-0">×</button>
              </span>
            ))}
            {selectedAuthors.map(author => (
              <span key={author} className="badge badge-secondary badge-sm gap-1 max-w-[140px]">
                <span className="truncate">{author}</span>
                <button onClick={() => toggleAuthor(author)} className="hover:text-error flex-shrink-0">×</button>
              </span>
            ))}
            {selectedSeries.map(series => (
              <span key={series} className="badge badge-accent badge-sm gap-1 max-w-[140px]">
                <span className="truncate">{series}</span>
                <button onClick={() => toggleSeries(series)} className="hover:text-error flex-shrink-0">×</button>
              </span>
            ))}
            {selectedTags.map(tag => (
              <span key={tag} className="badge badge-ghost badge-sm gap-1 max-w-[140px]">
                <span className="truncate">#{tag}</span>
                <button onClick={() => toggleTag(tag)} className="hover:text-error flex-shrink-0">×</button>
              </span>
            ))}
          </div>
        )}

        {/* Контент табов */}
        <div className="flex-1 overflow-y-auto">
          {/* Жанры */}
          {activeTab === 'genres' && (
            genreSearchQuery.trim() ? renderGenreSearchResults() : renderGenreTree()
          )}

          {/* Авторы */}
          {activeTab === 'authors' && (
            <div className="space-y-1">
              {/* Показать выбранных авторов сверху */}
              {selectedAuthors.map(author => (
                <label key={author} className="flex items-center gap-2 cursor-pointer text-sm">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-sm"
                    checked={true}
                    onChange={() => toggleAuthor(author)}
                  />
                  <span>{author}</span>
                </label>
              ))}
              {/* Результаты поиска (без уже выбранных) */}
              {displayItems.filter(a => !selectedAuthors.includes(a)).map(author => (
                <label key={author} className="flex items-center gap-2 cursor-pointer text-sm">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-sm"
                    checked={false}
                    onChange={() => toggleAuthor(author)}
                  />
                  <span>{author}</span>
                </label>
              ))}
              {searchLoading && <p className="text-sm text-base-content/50 text-center py-2">Поиск...</p>}
              {!searchQuery.trim() && selectedAuthors.length === 0 && (
                <p className="text-sm text-base-content/50 text-center py-4">Введите имя автора для поиска</p>
              )}
              {searchQuery.trim() && !searchLoading && displayItems.length === 0 && selectedAuthors.length === 0 && (
                <p className="text-sm text-base-content/50 text-center py-4">Нет авторов</p>
              )}
            </div>
          )}

          {/* Серии */}
          {activeTab === 'series' && (
            <div className="space-y-1">
              {selectedSeries.map(series => (
                <label key={series} className="flex items-center gap-2 cursor-pointer text-sm">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-sm"
                    checked={true}
                    onChange={() => toggleSeries(series)}
                  />
                  <span>{series}</span>
                </label>
              ))}
              {displayItems.filter(s => !selectedSeries.includes(s)).map(series => (
                <label key={series} className="flex items-center gap-2 cursor-pointer text-sm">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-sm"
                    checked={false}
                    onChange={() => toggleSeries(series)}
                  />
                  <span>{series}</span>
                </label>
              ))}
              {searchLoading && <p className="text-sm text-base-content/50 text-center py-2">Поиск...</p>}
              {!searchQuery.trim() && selectedSeries.length === 0 && (
                <p className="text-sm text-base-content/50 text-center py-4">Введите название серии для поиска</p>
              )}
              {searchQuery.trim() && !searchLoading && displayItems.length === 0 && selectedSeries.length === 0 && (
                <p className="text-sm text-base-content/50 text-center py-4">Нет серий</p>
              )}
            </div>
          )}

          {/* Теги */}
          {activeTab === 'tags' && (
            <div className="space-y-1">
              {selectedTags.map(tag => (
                <label key={tag} className="flex items-center gap-2 cursor-pointer text-sm">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-sm"
                    checked={true}
                    onChange={() => toggleTag(tag)}
                  />
                  <span>#{tag}</span>
                </label>
              ))}
              {displayItems.filter(t => !selectedTags.includes(t)).map(tag => (
                <label key={tag} className="flex items-center gap-2 cursor-pointer text-sm">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-sm"
                    checked={false}
                    onChange={() => toggleTag(tag)}
                  />
                  <span>#{tag}</span>
                </label>
              ))}
              {searchLoading && <p className="text-sm text-base-content/50 text-center py-2">Поиск...</p>}
              {!searchQuery.trim() && selectedTags.length === 0 && (
                <p className="text-sm text-base-content/50 text-center py-4">Введите тег для поиска</p>
              )}
              {searchQuery.trim() && !searchLoading && displayItems.length === 0 && selectedTags.length === 0 && (
                <p className="text-sm text-base-content/50 text-center py-4">Нет тегов</p>
              )}
            </div>
          )}
        </div>

      </div>
    </div>
  );
}
