import { BaseMetadataExtractor, BookMetadata } from './BaseExtractor';

/**
 * Экстрактор метаданных для формата DjVu.
 * DjVu.js работает только в браузере (IIFE + Web Worker),
 * поэтому при серверном импорте возвращаем только базовые данные из имени файла.
 */
export class DjvuExtractor extends BaseMetadataExtractor {
  async extract(file: File): Promise<BookMetadata> {
    return {
      title: file.name.replace(/\.[^/.]+$/, ''),
      authors: [],
      genres: [],
      description: '',
      language: 'ru',
      fileSize: file.size,
    };
  }
}
