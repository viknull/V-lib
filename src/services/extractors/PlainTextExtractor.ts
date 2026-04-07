import { BaseMetadataExtractor, BookMetadata } from './BaseExtractor';

/**
 * Экстрактор метаданных для TXT и MD файлов.
 * Метаданных в таких файлах нет — используем имя файла как заголовок.
 */
export class PlainTextExtractor extends BaseMetadataExtractor {
  async extract(file: File): Promise<BookMetadata> {
    const title = file.name.replace(/\.[^.]+$/, '').replace(/[-_]/g, ' ').trim();
    return {
      title: title || file.name,
      authors: [],
      genres: [],
      description: '',
      language: '',
      tags: [],
      fileSize: file.size,
    };
  }
}
