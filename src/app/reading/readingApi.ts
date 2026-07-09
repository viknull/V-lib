import type { Book, ReadingProgress } from '@/types';

export interface ReadingBook extends Book {
  progress?: ReadingProgress | null;
}

async function fetchBooks(): Promise<Book[]> {
  const response = await fetch('/api/books');
  if (!response.ok) {
    throw new Error('Failed to load books');
  }

  const data = await response.json();
  return data.books ?? [];
}

async function fetchBookProgress(bookId: number): Promise<ReadingProgress | null> {
  const response = await fetch(`/api/books/${bookId}/progress`);
  if (!response.ok) {
    return null;
  }

  const data = await response.json();
  return data.progress ?? null;
}

export async function fetchReadingBooks(): Promise<ReadingBook[]> {
  const books = await fetchBooks();
  const booksWithProgress = await Promise.all(
    books.map(async (book) => {
      const id = book.id;
      if (!id) return { ...book, progress: null };

      return {
        ...book,
        progress: await fetchBookProgress(id),
      };
    })
  );

  return booksWithProgress.filter((book) => book.progress && !book.progress.isCompleted);
}
