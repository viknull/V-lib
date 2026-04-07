'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, useEffect } from 'react';
import { MdSettings, MdLogout, MdAdminPanelSettings, MdBookmarks } from 'react-icons/md';
import { useLibraryFiltersStore } from '@/store/libraryFiltersStore';
import { useLibrariesStore } from '@/store/librariesStore';
import FilterPanel from '@/components/FilterPanel';
import LibrarySwitcher from '@/components/LibrarySwitcher';

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
  onLogout: () => void;
}

export default function Sidebar({ isOpen, onClose, onLogout }: SidebarProps) {
  const pathname = usePathname();
  const isLibraryRoute = pathname.startsWith('/library') || pathname.startsWith('/lib/');
  const [isAdmin, setIsAdmin] = useState(false);
  const librarySlug = pathname.match(/^\/lib\/([^/]+)/)?.[1];
  const { libraries } = useLibrariesStore();
  const currentLibrary = librarySlug ? libraries.find(l => l.slug === librarySlug) : undefined;

  useEffect(() => {
    fetch('/api/auth/me')
      .then((r) => r.json())
      .then((d) => setIsAdmin(d.user?.username === 'admin'))
      .catch(() => {});
  }, []);

  const {
    selectedGenres, selectedAuthors, selectedSeries, selectedTags,
    setSelectedGenres, setSelectedAuthors, setSelectedSeries, setSelectedTags,
    availableGenres, genreGroups, authorCount, seriesCount, tagCount,
  } = useLibraryFiltersStore();

  const navItems = [
    { href: '/bookmarks', label: 'Закладки', icon: MdBookmarks },
    { href: '/settings', label: 'Настройки', icon: MdSettings },
    ...(isAdmin ? [{ href: '/admin', label: 'Администрирование', icon: MdAdminPanelSettings }] : []),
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
      <aside className={clsx(
        'fixed top-0 left-0 h-full bg-base-100 shadow-xl z-50 transition-transform duration-300 flex flex-col',
        'w-72',
        isOpen ? 'translate-x-0' : '-translate-x-72 lg:translate-x-0'
      )}>
        {/* Логотип */}
        <div className="h-16 flex items-center px-6 border-b border-base-200 flex-shrink-0">
          <Link href="/library" className="text-xl font-bold text-primary">
            📚 BookLib
          </Link>
        </div>

        {/* Навигация + фильтры (скролл) */}
        <div className="flex-1 overflow-y-auto">
          {/* Переключатель библиотек */}
          <div className="pt-3">
            <LibrarySwitcher />
          </div>

          <div className="mx-4 border-t border-base-200 my-2" />

          <nav className="px-4 pb-2 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = pathname === item.href;
              return (
                <Link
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
                </Link>
              );
            })}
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
                  availableGenres={availableGenres}
                  genreGroups={genreGroups}
                  authorCount={authorCount}
                  seriesCount={seriesCount}
                  tagCount={tagCount}
                  libraryId={currentLibrary?.id}
                />
              </div>
            </>
          )}
        </div>

        {/* Низ панели */}
        <div className="flex-shrink-0 p-4 border-t border-base-200">
          <button
            onClick={onLogout}
            className="flex items-center gap-3 px-4 py-2.5 w-full rounded-lg hover:bg-error hover:text-error-content transition-colors"
          >
            <MdLogout size={20} />
            <span className="font-medium">Выйти</span>
          </button>
        </div>
      </aside>
    </>
  );
}
