import { useEffect, useState } from 'react';
import type { Book, BookMaterial } from '@/types';
import { fetchOnlineReaderBootstrap, loadOfflineReaderBook } from './readerApi';

export function useReaderBootstrap(bookId: number) {
  const [book, setBook] = useState<Book | null>(null);
  const [materials, setMaterials] = useState<BookMaterial[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;

    async function loadBootstrap() {
      setLoading(true);
      setError('');
      setMaterials([]);

      try {
        const offlineBook = await loadOfflineReaderBook(bookId);
        if (cancelled) return;

        setBook(offlineBook);
        setLoading(false);

        if (typeof navigator !== 'undefined' && !navigator.onLine) return;

        try {
          const onlineBootstrap = await fetchOnlineReaderBootstrap(bookId);
          if (cancelled || !onlineBootstrap) return;

          setBook(onlineBootstrap.book);
          setMaterials(onlineBootstrap.materials);
        } catch {
          // Materials are optional for offline reading; the book itself comes from IndexedDB.
        }
      } catch (err) {
        if (cancelled) return;

        setError(err instanceof Error ? err.message : 'Failed to load book');
        setLoading(false);
      }
    }

    void loadBootstrap();

    return () => {
      cancelled = true;
    };
  }, [bookId]);

  return {
    book,
    materials,
    loading,
    error,
  };
}
