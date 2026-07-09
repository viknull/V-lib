import { BookMetadata as BaseBookMetadata } from '@/types';
import type { ExtractOptions } from '@/services/extractors/BaseExtractor';
import { MetadataExtractorFactory, extractMetadata } from './extractors';
import { subjectsToGenres, extractTags } from '@/utils/genres';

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
}

/**
 * Сервис для извлечения метаданных из книг
 * Поддерживает форматы: EPUB, FB2, FBZ, PDF
 */
export class MetadataService {
  /**
   * Извлечь метаданные из файла
   */
  async extract(file: File, format: string, options?: ExtractOptions): Promise<BookMetadata> {
    try {
      console.log(`[META] extract: file=${file.name}, format=${format}, options.filePath=${options?.filePath ?? '—'}, options.skipCover=${options?.skipCover ?? false}`);
      // Использовать фабрику экстракторов
      const metadata = await extractMetadata(file, options);

      // Конвертировать жанры и теги
      const genres = subjectsToGenres(metadata.subjects || []);
      const tags = extractTags(metadata.subjects || [], genres);

      return {
        title: metadata.title,
        author: metadata.authors?.[0] || '',
        authors: metadata.authors || [],
        language: metadata.language,
        subjects: metadata.subjects,
        genres: genres.length > 0 ? genres : undefined,
        tags: tags.length > 0 ? tags : undefined,
        description: metadata.description,
        series: metadata.series,
        seriesIndex: metadata.seriesIndex,
        coverImageBlobUrl: metadata.coverImage ? await this.blobToDataUrl(metadata.coverImage).then(url => {
          console.log(`[META] cover blob → dataUrl: blob.size=${metadata.coverImage!.size}, type=${metadata.coverImage!.type}, dataUrl.len=${url.length}`);
          return url;
        }) : undefined,
        coverFileName: metadata.coverFileName,
        pageCount: metadata.pageCount,
        fileSize: metadata.fileSize,
      };
    } catch (error) {
      console.error('Metadata extraction error:', error);
      
      // Вернуть базовые метаданные при ошибке
      return {
        title: file.name.replace(/\.[^/.]+$/, ''),
        author: '',
        language: 'ru',
        subjects: [],
        genres: [],
        tags: [],
        description: '',
        coverImageBlobUrl: this.createPlaceholderCover(file.name.replace(/\.[^/.]+$/, '')),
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
   * Создать заглушку обложки если нет настоящей
   */
  createPlaceholderCover(title: string): string {
    const escapeXml = (str: string) =>
      str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
    const safeTitle = escapeXml(title.substring(0, 30)) + (title.length > 30 ? '...' : '');
    
    const svg = `
      <svg width="300" height="450" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="grad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" style="stop-color:#667eea;stop-opacity:1" />
            <stop offset="100%" style="stop-color:#764ba2;stop-opacity:1" />
          </linearGradient>
        </defs>
        <rect width="300" height="450" fill="url(#grad)"/>
        <text x="150" y="225" font-family="Arial" font-size="24" font-weight="bold" fill="white" text-anchor="middle">
          ${safeTitle}
        </text>
      </svg>
    `;
    return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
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
