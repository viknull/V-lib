import { useEffect, useState } from 'react';

export const LIBRARY_VIEW_MODE_STORAGE_KEY = 'library_viewMode';

const VIEW_MODE_COOKIE = 'book-lib-library-view-mode';

type LibraryViewMode = 'grid' | 'list';

export function useLibraryViewMode(initialViewMode: LibraryViewMode) {
  const [viewMode, setViewMode] = useState<LibraryViewMode>(initialViewMode);

  useEffect(() => {
    const storedViewMode = localStorage.getItem(LIBRARY_VIEW_MODE_STORAGE_KEY);
    if (storedViewMode === 'grid' || storedViewMode === 'list') {
      // Restore persisted user preference after hydration.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setViewMode(storedViewMode);
      document.cookie = `${VIEW_MODE_COOKIE}=${storedViewMode}; path=/; max-age=31536000; SameSite=Lax`;
    } else {
      localStorage.setItem(LIBRARY_VIEW_MODE_STORAGE_KEY, initialViewMode);
    }
  }, [initialViewMode]);

  return { viewMode, setViewMode };
}
