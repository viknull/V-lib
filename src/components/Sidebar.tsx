'use client';

import clsx from 'clsx';
import { usePathname } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { MdSettings, MdAdminPanelSettings, MdBookmarks, MdCloudDone, MdLibraryBooks } from 'react-icons/md';
import { useLibraryFiltersStore } from '@/store/libraryFiltersStore';
import { useLibrariesStore } from '@/store/librariesStore';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import FilterPanel from '@/components/FilterPanel';
import LibrarySwitcher from '@/components/LibrarySwitcher';
import PwaInstallButton from '@/components/PwaInstallButton';
import type { SidebarFilterSnapshot } from '@/types/libraryUi';
import type { Library } from '@/types/library';

const SettingsDialog = dynamic(() => import('@/components/reader/SettingsDialog'), {
  ssr: false,
});

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
  libraryId?: number;
  initialFilterMeta?: SidebarFilterSnapshot;
  initialLibraries?: Library[];
}

export default function Sidebar({
  isOpen,
  onClose,
  libraryId,
  initialFilterMeta,
  initialLibraries = [],
}: SidebarProps) {
  const pathname = usePathname();
  const isLibraryRoute = pathname.startsWith('/library') || pathname.startsWith('/lib/');
  const isOfflineRoute = pathname === '/offline';
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const { isAdmin, isReady: isUserReady } = useCurrentUser();
  const librarySlug = pathname.match(/^\/lib\/([^/]+)/)?.[1];
  const { libraries } = useLibrariesStore();
  const knownLibraries = libraries.length > 0 ? libraries : initialLibraries;
  const currentLibrary = librarySlug ? knownLibraries.find(l => l.slug === librarySlug) : undefined;

  const {
    selectedGenres, selectedAuthors, selectedSeries, selectedTags,
    setSelectedGenres, setSelectedAuthors, setSelectedSeries, setSelectedTags,
    setFiltersMeta,
    availableGenres, genreGroups, authorCount, seriesCount, tagCount, metadataLibraryId,
  } = useLibraryFiltersStore();
  const storeMetaReady = metadataLibraryId != null && metadataLibraryId === libraryId;
  const initialGenres = useMemo(
    () => initialFilterMeta?.genreGroups.flatMap((entry) => entry.genres) ?? [],
    [initialFilterMeta],
  );
  const visibleGenres = storeMetaReady ? availableGenres : initialFilterMeta ? initialGenres : availableGenres;
  const visibleGenreGroups = storeMetaReady ? genreGroups : initialFilterMeta?.genreGroups ?? genreGroups;
  const visibleAuthorCount = storeMetaReady ? authorCount : initialFilterMeta?.authorCount ?? authorCount;
  const visibleSeriesCount = storeMetaReady ? seriesCount : initialFilterMeta?.seriesCount ?? seriesCount;
  const visibleTagCount = storeMetaReady ? tagCount : initialFilterMeta?.tagCount ?? tagCount;

  useEffect(() => {
    if (!initialFilterMeta || libraryId == null || metadataLibraryId === libraryId) return;
    setFiltersMeta(
      initialGenres,
      initialFilterMeta.genreGroups,
      initialFilterMeta.authorCount,
      initialFilterMeta.seriesCount,
      initialFilterMeta.tagCount,
      libraryId,
    );
  }, [initialFilterMeta, initialGenres, libraryId, metadataLibraryId, setFiltersMeta]);

  const navItems = [
    { href: '/library', label: 'Каталог', icon: MdLibraryBooks },
    { href: '/bookmarks', label: 'Закладки', icon: MdBookmarks },
    { href: '/offline', label: 'Офлайн', icon: MdCloudDone },
  ];

  return (
    <>
      {/* Overlay для мобильных */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={onClose}
        />
      )}

      {/* Боковая панель */}
      <aside data-app-sidebar className={clsx(
        'fixed top-0 left-0 h-full bg-base-100 shadow-xl z-50 transition-transform duration-300 flex flex-col',
        'w-72',
        isOpen ? 'translate-x-0' : '-translate-x-72 lg:translate-x-0'
      )}>
        {/* Логотип */}
        <div className="h-16 flex items-center px-6 border-b border-base-200 shrink-0">
          <a href="/library" className="text-xl font-bold text-primary">
            📚 BookLib
          </a>
        </div>

        {/* Навигация + фильтры (скролл) */}
        <div className="flex-1 overflow-y-auto">
          {/* Переключатель библиотек */}
          {!isOfflineRoute && (
          <div className="pt-3">
            <LibrarySwitcher initialLibraries={initialLibraries} />
          </div>
          )}

          <div className="mx-4 border-t border-base-200 my-2" />

          <nav className="px-4 pb-2 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = item.href === '/library'
                ? pathname.startsWith('/library') || pathname.startsWith('/lib/')
                : pathname === item.href;
              return (
                <a
                  key={item.href}
                  href={item.href}
                  className={clsx(
                    'flex items-center gap-3 px-4 py-2.5 rounded-lg transition-colors',
                    isActive
                      ? 'bg-primary text-primary-content'
                      : 'hover:bg-base-200'
                  )}
                >
                  <Icon size={20} />
                  <span className="font-medium">{item.label}</span>
                </a>
              );
            })}
            {isAdmin ? (
              <a
                href="/admin"
                className={clsx(
                  'flex items-center gap-3 px-4 py-2.5 rounded-lg transition-colors',
                  pathname === '/admin'
                    ? 'bg-primary text-primary-content'
                    : 'hover:bg-base-200'
                )}
              >
                <MdAdminPanelSettings size={20} />
                <span className="font-medium">Администрирование</span>
              </a>
            ) : !isUserReady ? (
              <div
                aria-hidden="true"
                className="flex items-center gap-3 px-4 py-2.5 rounded-lg invisible"
              >
                <MdAdminPanelSettings size={20} />
                <span className="font-medium">Администрирование</span>
              </div>
            ) : null}
            <button
              className="flex w-full items-center gap-3 px-4 py-2.5 rounded-lg transition-colors hover:bg-base-200"
              onClick={() => setIsSettingsOpen(true)}
            >
              <MdSettings size={20} />
              <span className="font-medium">Настройки</span>
            </button>
            <PwaInstallButton />
          </nav>

          {/* Фильтры — только на страницах библиотеки */}
          {isLibraryRoute && (
            <>
              <div className="mx-4 border-t border-base-200" />
              <div className="p-3">
                <FilterPanel
                  selectedGenres={selectedGenres}
                  selectedAuthors={selectedAuthors}
                  selectedSeries={selectedSeries}
                  selectedTags={selectedTags}
                  onGenresChange={setSelectedGenres}
                  onAuthorsChange={setSelectedAuthors}
                  onSeriesChange={setSelectedSeries}
                  onTagsChange={setSelectedTags}
                  availableGenres={visibleGenres}
                  genreGroups={visibleGenreGroups}
                  authorCount={visibleAuthorCount}
                  seriesCount={visibleSeriesCount}
                  tagCount={visibleTagCount}
                  libraryId={libraryId ?? currentLibrary?.id}
                />
              </div>
            </>
          )}
        </div>

      </aside>

      {isSettingsOpen && (
        <SettingsDialog
          isOpen
          onClose={() => setIsSettingsOpen(false)}
        />
      )}
    </>
  );
}
