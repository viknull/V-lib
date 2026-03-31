'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useLibrariesStore } from '@/store/librariesStore';
import { useLibraryFiltersStore } from '@/store/libraryFiltersStore';

export default function LibrarySwitcher() {
  const { libraries, fetchLibraries } = useLibrariesStore();
  const pathname = usePathname();
  const router = useRouter();
  const { clearAll } = useLibraryFiltersStore();

  useEffect(() => {
    fetchLibraries();
  }, [fetchLibraries]);

  // Определяем текущую библиотеку по URL
  const match = pathname.match(/^\/lib\/([^/]+)/);
  const currentSlug = match?.[1];
  const current = libraries.find((l) => l.slug === currentSlug) ?? null;

  const switchTo = (slug: string) => {
    if (slug === currentSlug) return;
    clearAll();
    router.push(`/lib/${slug}`);
  };

  if (libraries.length === 0) return null;

  return (
    <div className="px-4 pb-2">
      <p className="text-xs text-base-content/50 uppercase font-semibold mb-2 px-1">Библиотеки</p>
      <div className="space-y-0.5">
        {libraries.map((lib) => {
          const isActive = current?.id === lib.id;
          return (
            <button
              key={lib.id}
              onClick={() => switchTo(lib.slug)}
              className={`flex items-center gap-2.5 w-full px-3 py-2 rounded-lg text-sm transition-colors text-left ${
                isActive
                  ? 'bg-primary text-primary-content font-medium'
                  : 'hover:bg-base-200 text-base-content'
              }`}
            >
              <span className="text-base">{lib.icon ?? '📚'}</span>
              <span className="truncate">{lib.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
