'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useLibrariesStore } from '@/store/librariesStore';
import type { Library } from '@/types/library';

interface LibrarySwitcherProps {
  initialLibraries?: Library[];
}

export default function LibrarySwitcher({ initialLibraries = [] }: LibrarySwitcherProps) {
  const {
    libraries,
    hydrateLibraries,
    fetchLibraries,
    pendingSlug,
    beginNavigation,
    finishNavigation,
  } = useLibrariesStore();
  const pathname = usePathname();
  const router = useRouter();
  const visibleLibraries = libraries.length > 0 ? libraries : initialLibraries;

  useEffect(() => {
    if (initialLibraries.length > 0) {
      hydrateLibraries(initialLibraries);
      return;
    }
    void fetchLibraries();
  }, [fetchLibraries, hydrateLibraries, initialLibraries]);

  // Определяем текущую библиотеку по URL
  const match = pathname.match(/^\/lib\/([^/]+)/);
  const currentSlug = match?.[1];
  const current = visibleLibraries.find((l) => l.slug === currentSlug) ?? null;

  useEffect(() => {
    if (!pendingSlug) return;
    if (pendingSlug === currentSlug) {
      finishNavigation(pendingSlug);
      return;
    }

    // Do not leave the switcher permanently busy after a failed/cancelled request.
    const timeout = window.setTimeout(() => finishNavigation(pendingSlug), 15_000);
    return () => window.clearTimeout(timeout);
  }, [currentSlug, finishNavigation, pendingSlug]);

  const hrefFor = (slug: string) => `/lib/${encodeURIComponent(slug)}`;

  const prefetch = (slug: string) => {
    if (slug !== currentSlug) router.prefetch(hrefFor(slug));
  };

  if (visibleLibraries.length === 0) return null;

  return (
    <div className="px-4 pb-2">
      <p className="text-xs text-base-content/50 uppercase font-semibold mb-2 px-1">Библиотеки</p>
      <div className="space-y-0.5" aria-busy={pendingSlug != null}>
        {visibleLibraries.map((lib) => {
          const isActive = current?.id === lib.id;
          const isPending = pendingSlug === lib.slug && !isActive;
          const isLeavingCurrent = isActive && pendingSlug != null && pendingSlug !== currentSlug;
          const isHighlighted = isPending || (isActive && !isLeavingCurrent);
          return (
            <Link
              key={lib.id}
              href={hrefFor(lib.slug)}
              prefetch={false}
              onClick={(event) => {
                if (isActive) {
                  event.preventDefault();
                  return;
                }
                beginNavigation(lib.slug);
              }}
              onPointerEnter={() => prefetch(lib.slug)}
              onFocus={() => prefetch(lib.slug)}
              aria-current={isActive ? 'page' : undefined}
              aria-label={isPending ? `Загружается библиотека ${lib.name}` : undefined}
              className={`flex items-center gap-2.5 w-full px-3 py-2 rounded-lg text-sm transition-colors text-left ${
                isHighlighted
                  ? 'bg-primary text-primary-content font-medium'
                  : 'hover:bg-base-200 text-base-content'
              }`}
            >
              <span className="text-base">{lib.icon ?? '📚'}</span>
              <span className="min-w-0 flex-1 truncate">{lib.name}</span>
              {isPending && (
                <span
                  className="loading loading-spinner loading-xs shrink-0"
                  style={{ color: 'var(--color-primary-content)' }}
                  aria-hidden="true"
                />
              )}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
