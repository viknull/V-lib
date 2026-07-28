'use client';

import dynamic from 'next/dynamic';
import { MdArrowBack } from 'react-icons/md';
import MaterialFloatButton from '@/components/reader/MaterialFloatButton';
import { usePageTitle } from '@/hooks/usePageTitle';
import { useReaderBootstrap } from './useReaderBootstrap';
import { useReaderProgressNotifications } from './useReaderProgressNotifications';

const ViewerLoading = () => (
  <div className="flex h-screen items-center justify-center">
    <span className="loading loading-spinner loading-lg" />
  </div>
);

const FoliateViewer = dynamic(() => import('@/components/FoliateViewer'), {
  ssr: false,
  loading: ViewerLoading,
});
const PdfViewer = dynamic(() => import('@/components/reader/PdfViewer'), {
  ssr: false,
  loading: ViewerLoading,
});
const DjvuViewer = dynamic(() => import('@/components/reader/DjvuViewer'), {
  ssr: false,
  loading: ViewerLoading,
});

interface ReaderClientProps {
  bookId: number;
  formatOverride?: string | null;
  onBack: () => void;
}

export default function ReaderClient({ bookId, formatOverride, onBack }: ReaderClientProps) {
  const normalizedFormatOverride = formatOverride?.toUpperCase() || null;
  const { book, materials, loading, error } = useReaderBootstrap(bookId);
  const { activeNotifications, handleProgress, markReady } = useReaderProgressNotifications(bookId, materials);
  usePageTitle(book?.title ?? null);

  if (loading) return <ViewerLoading />;

  if (error || !book) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="text-center">
          <p className="mb-4 text-error">{error || 'Book not found'}</p>
          <button className="btn btn-primary" onClick={onBack}>
            <MdArrowBack className="mr-2" />
            Назад
          </button>
        </div>
      </div>
    );
  }

  const effectiveFormat = (normalizedFormatOverride || book.primaryFormat || '').toUpperCase();
  const isPdf = effectiveFormat === 'PDF';
  const isDjvu = effectiveFormat === 'DJVU';

  return (
    <div className="relative h-screen bg-base-200">
      {isDjvu ? (
        <DjvuViewer
          book={book}
          format={normalizedFormatOverride ?? undefined}
          onBack={onBack}
          onProgress={handleProgress}
          onLoad={markReady}
        />
      ) : isPdf ? (
        <PdfViewer
          book={book}
          format={normalizedFormatOverride ?? undefined}
          onBack={onBack}
          onProgress={handleProgress}
          onLoad={markReady}
        />
      ) : (
        <FoliateViewer
          book={book}
          format={normalizedFormatOverride ?? undefined}
          onBack={onBack}
          onProgress={handleProgress}
          onLoad={markReady}
        />
      )}
      <MaterialFloatButton
        materials={activeNotifications}
        allMaterials={materials}
        bookId={bookId}
      />
    </div>
  );
}
