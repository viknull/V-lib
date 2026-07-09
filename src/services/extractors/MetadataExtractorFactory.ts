import { BookMetadata, ExtractOptions } from './BaseExtractor';
import { BaseMetadataExtractor } from './BaseExtractor';
import { EpubExtractor } from './EpubExtractor';
import { Fb2Extractor } from './Fb2Extractor';
import { PdfExtractor } from './PdfExtractor';
import { DjvuExtractor } from './DjvuExtractor';
import { PlainTextExtractor } from './PlainTextExtractor';

/**
 * Фабрика экстракторов метаданных
 * Определяет формат файла и возвращает соответствующий экстрактор
 */
export class MetadataExtractorFactory {
  private static extractors = {
    epub: new EpubExtractor(),
    fb2: new Fb2Extractor(),
    pdf: new PdfExtractor(),
    djvu: new DjvuExtractor(),
    txt: new PlainTextExtractor(),
    md: new PlainTextExtractor(),
  };

  /**
   * Получить экстрактор для файла
   */
  static getExtractor(file: File): BaseMetadataExtractor | null {
    const format = this.detectFormat(file);
    if (!format) return null;
    return this.extractors[format as keyof typeof this.extractors] || null;
  }

  /**
   * Извлечь метаданные из файла
   */
  static async extract(file: File, options?: ExtractOptions): Promise<BookMetadata> {
    const extractor = this.getExtractor(file);
    if (!extractor) {
      throw new Error(`Unsupported file format: ${file.type || file.name.split('.').pop()}`);
    }
    return extractor.extract(file, options);
  }

  /**
   * Определить формат файла
   */
  private static detectFormat(file: File): string | null {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const type = file.type.toLowerCase();

    // Проверка по расширению
    const extMap: Record<string, string> = {
      epub: 'epub',
      fb2: 'fb2',
      fbz: 'fb2',
      pdf: 'pdf',
      djvu: 'djvu',
      txt: 'txt',
      md: 'md',
      markdown: 'md',
    };

    if (extMap[ext]) {
      return extMap[ext];
    }

    // Проверка по MIME типу
    const typeMap: Record<string, string> = {
      'application/epub+zip': 'epub',
      'application/fb2': 'fb2',
      'application/pdf': 'pdf',
      'image/vnd.djvu': 'djvu',
      'image/x-djvu': 'djvu',
    };

    if (typeMap[type]) {
      return typeMap[type];
    }

    // Проверка по сигнатуре файла (первые байты)
    // Для простоты возвращаем null, если не удалось определить по расширению
    return null;
  }

  /**
   * Проверить поддерживается ли формат
   */
  static isSupported(file: File): boolean {
    return this.detectFormat(file) !== null;
  }

  /**
   * Получить список поддерживаемых форматов
   */
  static getSupportedFormats(): string[] {
    return ['epub', 'fb2', 'fbz', 'pdf', 'djvu', 'txt', 'md'];
  }

  /**
   * Получить строку поддерживаемых расширений для input accept
   */
  static getAcceptString(): string {
    return '.epub,.fb2,.fbz,.pdf,.djvu,.txt,.md';
  }
}

// Экспорт для удобства
export const extractMetadata = async (file: File, options?: ExtractOptions) => {
  return MetadataExtractorFactory.extract(file, options);
};
