import { BookMetadata as BaseBookMetadata } from '@/types';
import type { ExtractOptions } from '@/services/extractors/BaseExtractor';
import { MetadataExtractorFactory, extractMetadata } from './extractors';
import { subjectsToGenres, extractTags } from '@/utils/genres';
import { cleanBookTitle, normalizeBookMetadata } from './metadata/metadataNormalizer';

export interface BookMetadata extends BaseBookMetadata {
  authors?: string[];
  genres?: string[];
  tags?: string[];
  description?: string;
  series?: string;
  seriesIndex?: number;
  coverFileName?: string;
  pageCount?: number;
  fileSize?: number;
  isbn?: string;
}

/**
 * Сервис для извлечения метаданных из книг
 * Поддерживает форматы: EPUB, FB2, FBZ, PDF
 */
export class MetadataService {
  /**
   * Извлечь метаданные из файла
   */
  async extract(file: File, _format: string, options?: ExtractOptions): Promise<BookMetadata> {
    try {
      // Использовать фабрику экстракторов
      const metadata = await extractMetadata(file, options);
      const normalized = normalizeBookMetadata(metadata);
      const fallbackTitle = cleanBookTitle(file.name.replace(/\.[^/.]+$/, '')) || file.name;

      // Конвертировать жанры и теги
      const genres = subjectsToGenres(metadata.subjects || []);
      const tags = extractTags(metadata.subjects || [], genres);

      return {
        title: normalized.title || fallbackTitle,
        author: normalized.authors[0] || '',
        authors: normalized.authors,
        language: normalized.language,
        isbn: normalized.isbn,
        subjects: metadata.subjects,
        genres: genres.length > 0 ? genres : undefined,
        tags: tags.length > 0 ? tags : undefined,
        description: normalized.description,
        series: metadata.series,
        seriesIndex: metadata.seriesIndex,
        coverImageBlobUrl: metadata.coverImage ? await this.blobToDataUrl(metadata.coverImage) : undefined,
        coverFileName: metadata.coverFileName,
        pageCount: metadata.pageCount,
        fileSize: metadata.fileSize,
      };
    } catch (error) {
      // Extraction failures are expected for malformed files. Do not invent a
      // language or cover: those values participate in filtering and merge.
      console.warn(`[META] metadata extraction failed for "${file.name}":`, error instanceof Error ? error.message : error);
      const fallbackTitle = cleanBookTitle(file.name.replace(/\.[^/.]+$/, '')) || file.name;
      return {
        title: fallbackTitle,
        author: '',
        authors: [],
        subjects: [],
        genres: [],
        tags: [],
        fileSize: file.size,
      };
    }
  }

  /**
   * Преобразовать Blob в Data URL (работает и в Node.js, и в браузере)
   */
  private async blobToDataUrl(blob: Blob): Promise<string> {
    const arrayBuffer = await blob.arrayBuffer();
    const buf = Buffer.from(arrayBuffer);
    return `data:${blob.type || 'image/jpeg'};base64,${buf.toString('base64')}`;
  }

  /**
   * Преобразовать subjects в жанры и теги
   */
  processSubjects(subjects: string[]): { genres: string[]; tags: string[] } {
    const genres = subjectsToGenres(subjects);
    const tags = extractTags(subjects, genres);
    return { genres, tags };
  }

  /**
   * Получить список поддерживаемых форматов
   */
  getSupportedFormats(): string[] {
    return MetadataExtractorFactory.getSupportedFormats();
  }

  /**
   * Получить строку accept для input file
   */
  getAcceptString(): string {
    return MetadataExtractorFactory.getAcceptString();
  }
}

export const metadataService = new MetadataService();
