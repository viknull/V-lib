'use client';

import { useEffect, useState } from 'react';
import { Book, BookSection } from '@/types';

/**
 * Страница для тестирования и отладки
 * Доступна только в development режиме
 */
export default function DebugPage() {
  const [books, setBooks] = useState<Book[]>([]);
  const [selectedBook, setSelectedBook] = useState<Book | null>(null);
  const [sections, setSections] = useState<BookSection[]>([]);
  const [progress, setProgress] = useState<any>(null);
  const [sectionContent, setSectionContent] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    loadBooks();
  }, []);

  const loadBooks = async () => {
    try {
      const res = await fetch('/api/books');
      const data = await res.json();
      setBooks(data.books || []);
    } catch (err) {
      setError('Failed to load books: ' + err);
    }
  };

  const selectBook = async (book: Book) => {
    setSelectedBook(book);
    setLoading(true);
    setError('');

    try {
      // Загружаем секции
      const sectionsRes = await fetch(`/api/books/${book.id}/sections`);
      const sectionsData = await sectionsRes.json();
      setSections(sectionsData.sections || []);

      // Загружаем прогресс
      const progressRes = await fetch(`/api/books/${book.id}/progress`);
      const progressData = await progressRes.json();
      setProgress(progressData.progress);
    } catch (err) {
      setError('Failed to load book data: ' + err);
    } finally {
      setLoading(false);
    }
  };

  const loadSectionContent = async (index: number) => {
    if (!selectedBook) return;
    
    setLoading(true);
    try {
      const res = await fetch(`/api/books/${selectedBook.id}/sections/${index}/content`);
      const data = await res.json();
      setSectionContent(data.content?.substring(0, 500) || 'No content');
    } catch (err) {
      setError('Failed to load section: ' + err);
    } finally {
      setLoading(false);
    }
  };

  const saveTestProgress = async () => {
    if (!selectedBook) return;
    
    try {
      await fetch(`/api/books/${selectedBook.id}/progress`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cfi: `epubcfi(/6/${Math.floor(Math.random() * 10)}!/)`,
          sectionIndex: Math.floor(Math.random() * sections.length),
          fraction: Math.random(),
          scrollPosition: Math.floor(Math.random() * 2000),
        }),
      });
      
      // Перезагружаем прогресс
      const progressRes = await fetch(`/api/books/${selectedBook.id}/progress`);
      const progressData = await progressRes.json();
      setProgress(progressData.progress);
      
      alert('Progress saved successfully!');
    } catch (err) {
      alert('Error: ' + err);
    }
  };

  const clearProgress = async () => {
    if (!selectedBook) return;
    
    try {
      await fetch(`/api/books/${selectedBook.id}/progress`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cfi: null,
          sectionIndex: 0,
          fraction: 0,
          scrollPosition: 0,
        }),
      });
      
      setProgress(null);
      alert('Progress cleared!');
    } catch (err) {
      alert('Error: ' + err);
    }
  };

  if (process.env.NODE_ENV !== 'development') {
    return <div className="p-4">This page is only available in development mode</div>;
  }

  return (
    <div className="min-h-screen bg-base-200 p-4">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-3xl font-bold mb-6">🐛 Debug & Test Page</h1>

        {/* Список книг */}
        <div className="card bg-base-100 shadow-md mb-4">
          <div className="card-body">
            <h2 className="card-title">Books ({books.length})</h2>
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Author</th>
                    <th>Format</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {books.map(book => (
                    <tr key={book.id} className={selectedBook?.id === book.id ? 'active' : ''}>
                      <td>{book.title}</td>
                      <td>{book.author || '-'}</td>
                      <td>
                        <span className="badge badge-ghost">{book.primaryFormat}</span>
                      </td>
                      <td>
                        <button 
                          className="btn btn-sm btn-primary"
                          onClick={() => selectBook(book)}
                        >
                          Select
                        </button>
                      </td>
                    </tr>
                  ))}
                  {books.length === 0 && (
                    <tr>
                      <td colSpan={4} className="text-center text-base-content/50">
                        No books uploaded yet
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {selectedBook && (
          <>
            {/* Информация о книге */}
            <div className="card bg-base-100 shadow-md mb-4">
              <div className="card-body">
                <h2 className="card-title">Book Details</h2>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <strong>ID:</strong> {selectedBook.id}
                  </div>
                  <div>
                    <strong>Format:</strong> {selectedBook.primaryFormat}
                  </div>
                  <div>
                    <strong>File Size:</strong> {(selectedBook.totalFileSize || 0) / 1024 / 1024} MB
                  </div>
                  <div>
                    <strong>Author:</strong> {selectedBook.author || '-'}
                  </div>
                  <div>
                    <strong>Language:</strong> {selectedBook.language || '-'}
                  </div>
                </div>
              </div>
            </div>

            {/* Прогресс */}
            <div className="card bg-base-100 shadow-md mb-4">
              <div className="card-body">
                <h2 className="card-title">Reading Progress</h2>
                {progress ? (
                  <div className="space-y-2">
                    <div><strong>CFI:</strong> {progress.locationCfi || 'N/A'}</div>
                    <div><strong>Section:</strong> {progress.sectionIndex || 0}</div>
                    <div><strong>Fraction:</strong> {(progress.fraction || 0) * 100}%</div>
                    <div><strong>Scroll:</strong> {progress.scrollPosition || 0}px</div>
                    <div><strong>Completed:</strong> {progress.isCompleted ? 'Yes' : 'No'}</div>
                    <progress 
                      className="progress progress-primary w-full" 
                      value={(progress.fraction || 0) * 100} 
                      max={100}
                    />
                  </div>
                ) : (
                  <p className="text-base-content/50">No progress saved</p>
                )}
                <div className="card-actions mt-4">
                  <button className="btn btn-sm btn-primary" onClick={saveTestProgress}>
                    Save Random Progress
                  </button>
                  <button className="btn btn-sm btn-error" onClick={clearProgress}>
                    Clear Progress
                  </button>
                </div>
              </div>
            </div>

            {/* Секции */}
            <div className="card bg-base-100 shadow-md mb-4">
              <div className="card-body">
                <h2 className="card-title">Sections ({sections.length})</h2>
                <div className="overflow-x-auto">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Title</th>
                        <th>Href</th>
                        <th>Size</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sections.map((section, index) => (
                        <tr key={section.href || index}>
                          <td>{index}</td>
                          <td>{section.title}</td>
                          <td className="text-xs font-mono">{section.href?.substring(0, 30)}...</td>
                          <td>{section.size || 0} bytes</td>
                          <td>
                            <button 
                              className="btn btn-sm btn-secondary"
                              onClick={() => loadSectionContent(index)}
                            >
                              Load Content
                            </button>
                          </td>
                        </tr>
                      ))}
                      {sections.length === 0 && (
                        <tr>
                          <td colSpan={5} className="text-center text-base-content/50">
                            No sections found
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Контент секции */}
            {sectionContent && (
              <div className="card bg-base-100 shadow-md">
                <div className="card-body">
                  <h2 className="card-title">Section Content (preview)</h2>
                  <pre className="bg-base-200 p-4 rounded text-xs overflow-x-auto">
                    {sectionContent}...
                  </pre>
                </div>
              </div>
            )}
          </>
        )}

        {error && (
          <div className="alert alert-error mt-4">
            <span>{error}</span>
          </div>
        )}

        {loading && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
            <span className="loading loading-spinner loading-lg"></span>
          </div>
        )}
      </div>
    </div>
  );
}
