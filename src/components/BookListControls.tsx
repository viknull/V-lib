'use client';

import { MdGridView, MdViewList, MdSort, MdSearch } from 'react-icons/md';

export interface SimpleSortOption {
  value: string;
  label: string;
}

export interface DirectionalSortGroup {
  base: string;
  /** Sort value for descending direction */
  desc: string;
  /** Sort value for ascending direction */
  asc: string;
  label: string;
}

interface BookListControlsProps {
  // Search
  searchQuery: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder?: string;

  // Sort
  sortBy: string;
  onSortChange: (value: string) => void;
  /** Simple flat list of sort options */
  sortOptions?: SimpleSortOption[];
  /** Directional sort groups (separate asc/desc toggles per field) */
  sortGroups?: DirectionalSortGroup[];
  /** localStorage key for persisting sort selection */
  sortStorageKey?: string;

  // View mode
  viewMode: 'grid' | 'list';
  onViewModeChange: (mode: 'grid' | 'list') => void;
  /** localStorage key for persisting view mode */
  viewModeStorageKey?: string;
  /** Cookie key for SSR-compatible persisted view mode */
  viewModeCookieKey?: string;

  /** Extra elements placed before the search input (e.g. action buttons) */
  leading?: React.ReactNode;

  className?: string;
}

export default function BookListControls({
  searchQuery,
  onSearchChange,
  searchPlaceholder = 'Поиск по названию или автору...',
  sortBy,
  onSortChange,
  sortOptions,
  sortGroups,
  sortStorageKey,
  viewMode,
  onViewModeChange,
  viewModeStorageKey,
  viewModeCookieKey = 'book-lib-library-view-mode',
  leading,
  className = '',
}: BookListControlsProps) {
  const handleSort = (value: string) => {
    onSortChange(value);
    if (sortStorageKey) localStorage.setItem(sortStorageKey, value);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  };

  const handleViewMode = (mode: 'grid' | 'list') => {
    onViewModeChange(mode);
    if (viewModeStorageKey) localStorage.setItem(viewModeStorageKey, mode);
    if (viewModeCookieKey) {
      document.cookie = `${viewModeCookieKey}=${mode}; path=/; max-age=31536000; SameSite=Lax`;
    }
  };

  return (
    <div className={`flex flex-wrap items-center gap-3 ${className}`}>
      {leading}

      {/* Search */}
      <label className="input input-bordered flex items-center gap-2 flex-1 min-w-[200px]">
        <MdSearch size={16} className="text-base-content/40 shrink-0" />
        <input
          type="search"
          placeholder={searchPlaceholder}
          className="grow bg-transparent outline-none"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
        />
      </label>

      <div className="flex items-center gap-1 shrink-0">
        {/* Sort dropdown */}
        <div className="dropdown dropdown-end">
          <div tabIndex={0} className="btn btn-sm btn-ghost">
            <MdSort size={18} />
          </div>
          <ul tabIndex={0} className="dropdown-content z-[50] menu p-2 shadow-lg bg-base-100 rounded-box w-56">
            {sortGroups ? (
              sortGroups.map(({ base, desc, asc, label }) => {
                const isDesc = sortBy === desc;
                const isAsc = sortBy === asc;
                return (
                  <li key={base}>
                    <span className="flex items-center gap-1.5 px-2 py-1.5">
                      <span className="inline-flex gap-0.5">
                        <button
                          className={`btn btn-xs btn-square text-base leading-none ${isDesc ? 'btn-primary' : 'btn-ghost opacity-40 hover:opacity-100'}`}
                          onClick={(e) => { e.stopPropagation(); handleSort(desc); }}
                          title="По убыванию"
                        >
                          &#9660;
                        </button>
                        <button
                          className={`btn btn-xs btn-square text-base leading-none ${isAsc ? 'btn-primary' : 'btn-ghost opacity-40 hover:opacity-100'}`}
                          onClick={(e) => { e.stopPropagation(); handleSort(asc); }}
                          title="По возрастанию"
                        >
                          &#9650;
                        </button>
                      </span>
                      <span
                        className="flex-1 cursor-pointer"
                        onClick={() => handleSort(isAsc ? asc : desc)}
                      >
                        {label}
                      </span>
                    </span>
                  </li>
                );
              })
            ) : (
              (sortOptions ?? []).map(({ value, label }) => (
                <li key={value}>
                  <button
                    className={`text-sm ${sortBy === value ? 'font-semibold text-primary' : ''}`}
                    onClick={() => handleSort(value)}
                  >
                    {label}
                    {sortBy === value && <span className="ml-auto">✓</span>}
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>

        {/* View mode */}
        <button
          className={`btn btn-sm ${viewMode === 'grid' ? 'btn-active' : 'btn-ghost'}`}
          onClick={() => handleViewMode('grid')}
        >
          <MdGridView size={18} />
        </button>
        <button
          className={`btn btn-sm ${viewMode === 'list' ? 'btn-active' : 'btn-ghost'}`}
          onClick={() => handleViewMode('list')}
        >
          <MdViewList size={18} />
        </button>
      </div>
    </div>
  );
}
