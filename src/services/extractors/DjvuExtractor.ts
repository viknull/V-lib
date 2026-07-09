import { BaseMetadataExtractor, BookMetadata } from './BaseExtractor';
import { parseFilename, stripExtension } from './filenameParser';

/**
 * Экстрактор метаданных для формата DjVu.
 * DjVu.js работает только в браузере (IIFE + Web Worker),
 * поэтому при серверном импорте возвращаем данные из имени файла
 * (title, author, year) через parseFilename.
 */
export class DjvuExtractor extends BaseMetadataExtractor {
  async extract(file: File): Promise<BookMetadata> {
    const stem = stripExtension(file.name);
    const parsed = parseFilename(stem);

    const fallbackTitle = stem
      .replace(/_/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    return {
      title: parsed.title || fallbackTitle,
      authors: parsed.author ? this.splitAuthors(parsed.author) : [],
      genres: [],
      description: '',
      date: parsed.year ? `${parsed.year}` : undefined,
      language: 'ru',
      fileSize: file.size,
    };
  }
}
