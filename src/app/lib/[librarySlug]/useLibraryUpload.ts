import { useCallback, useState } from 'react';
import { uploadBook } from './libraryPageApi';

type ToastType = 'success' | 'error' | 'info';

interface UseLibraryUploadParams {
  libraryId: number | null;
  onUploaded: () => void;
  showToast: (message: string, type?: ToastType) => void;
}

export function useLibraryUpload({
  libraryId,
  onUploaded,
  showToast,
}: UseLibraryUploadParams) {
  const [uploading, setUploading] = useState(false);

  const handleUpload = useCallback(async (file: File) => {
    if (!libraryId) return;
    setUploading(true);
    try {
      const uploadedBook = await uploadBook(file, libraryId);
      showToast(`Книга "${uploadedBook?.title || file.name}" добавлена`, 'success');
      onUploaded();
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Ошибка загрузки', 'error');
    } finally {
      setUploading(false);
    }
  }, [libraryId, onUploaded, showToast]);

  return { uploading, handleUpload };
}
