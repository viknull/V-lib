'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Book, ReadingProgress } from '@/types';
import { MdBook, MdPlayArrow } from 'react-icons/md';
import { usePageTitle } from '@/hooks/usePageTitle';

interface ReadingBook extends Book {
  progress?: ReadingProgress;
}

export default function ReadingPage() {
  usePageTitle('Читаю');
  const router = useRouter();
  const [books, setBooks] = useState<ReadingBook[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadReadingBooks();
  }, []);

  const loadReadingBooks = async () => {
    try {
      // Загружаем все книги
      const booksRes = await fetch('/api/books');
      if (!booksRes.ok) throw new Error('Failed to load books');
      const booksData = await booksRes.json();
      
      // Для каждой книги загружаем прогресс
      const booksWithProgress = await Promise.all(
        (booksData.books || []).map(async (book: Book) => {
          const progressRes = await fetch(`/api/books/${book.id}/progress`);
          const progressData = await progressRes.json();
          return {
            ...book,
            progress: progressData.progress,
          };
        })
      );

      // Фильтруем только читаемые (не завершённые)
      const reading = booksWithProgress.filter(
        (b: ReadingBook) => b.progress && !b.progress.isCompleted
      );

      setBooks(reading);
    } catch (error) {
      console.error('Error loading reading books:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleContinueReading = (bookId: number) => {
    router.push(`/reader/${bookId}`);
  };

  const getProgressPercent = (progress?: ReadingProgress) => {
    if (!progress) return 0;
    return Math.round((progress.fraction || 0) * 100);
  };

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-3xl font-bold mb-2">Читаю</h1>
        <p className="text-base-content/70">
          {books.length} {books.length === 1 ? 'книга' : books.length < 5 ? 'книги' : 'книг'} в процессе чтения
        </p>
      </div>

      {loading ? (
        <div className="flex justify-center items-center h-64">
          <span className="loading loading-spinner loading-lg"></span>
        </div>
      ) : books.length === 0 ? (
        <div className="text-center py-20 bg-base-100 rounded-lg">
          <div className="text-6xl mb-4">📖</div>
          <h2 className="text-2xl font-bold mb-2">Нет активных книг</h2>
          <p className="text-base-content/70 mb-4">
            Начните читать книгу из библиотеки
          </p>
          <button 
            className="btn btn-primary"
            onClick={() => router.push('/library')}
          >
            <MdBook className="mr-2" />
            Перейти в библиотеку
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {books.map(book => (
            <div 
              key={book.id}
              className="card bg-base-100 shadow-md hover:shadow-xl transition-shadow cursor-pointer"
              onClick={() => handleContinueReading(book.id!)}
            >
              <div className="card-body p-4">
                <div className="flex items-start gap-4">
                  {/* Обложка */}
                  <div className="relative w-20 h-28 flex-shrink-0 bg-base-200 rounded">
                    {book.coverPath ? (
                      <img
                        src={`/api/books/${book.id}/cover`}
                        alt={book.title}
                        className="w-full h-full object-cover rounded"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <MdBook size={32} className="text-base-content/20" />
                      </div>
                    )}
                  </div>

                  {/* Информация */}
                  <div className="flex-1">
                    <h3 className="font-bold text-lg mb-1">{book.title}</h3>
                    {(book.authors?.length || book.author) && (
                      <p className="text-base-content/70 text-sm mb-3">
                        {book.authors && book.authors.length > 1
                          ? book.authors.join(', ')
                          : book.author}
                      </p>
                    )}

                    {/* Прогресс */}
                    {book.progress && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-base-content/70">
                            {book.progress.sectionIndex !== undefined 
                              ? `Глава ${book.progress.sectionIndex + 1}`
                              : 'В процессе'
                            }
                          </span>
                          <span className="font-semibold text-primary">
                            {getProgressPercent(book.progress)}%
                          </span>
                        </div>
                        <progress 
                          className="progress progress-primary w-full" 
                          value={getProgressPercent(book.progress)} 
                          max={100}
                        />
                      </div>
                    )}

                    {/* Кнопка продолжить */}
                    <div className="mt-3">
                      <button className="btn btn-primary btn-sm">
                        <MdPlayArrow className="mr-1" />
                        Продолжить чтение
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
