/**
 * Опции для извлечения метаданных
 */
export interface ExtractOptions {
  /** Пропустить извлечение обложки (если она уже есть в кэше) */
  skipCover?: boolean;
  /** Путь к файлу на диске (для Node.js извлечения обложки) */
  filePath?: string;
  /** Куда сохранять извлечённую обложку (Node.js) */
  coversPath?: string;
  /** Уже загруженный буфер файла — позволяет избежать лишних копий в import pipeline */
  buffer?: Buffer;
  /** Профиль извлечения: быстрый импорт, полный импорт или интерактивный сценарий */
  profile?: 'import-fast' | 'import-full' | 'interactive';
  /** Максимум страниц для текстового fallback */
  maxTextPages?: number;
  /** Максимум страниц для поиска обложки */
  maxCoverPages?: number;
  /** Включить подробные логи экстрактора */
  debug?: boolean;
}

/**
 * Базовый интерфейс для всех парсеров метаданных
 */
export interface BookMetadata {
  title: string;
  authors: string[];
  genres: string[];
  description: string;
  date?: string;
  isbn?: string;
  language: string;
  publisher?: string;
  series?: string;
  seriesIndex?: number;
  tags?: string[];
  coverImage?: Blob;
  coverFileName?: string;
  coverSavedPath?: string; // Полный путь к сохранённной обложке на диске
  subjects?: string[];
  pageCount?: number;
  fileSize?: number;
}

/**
 * Базовый класс для всех экстракторов метаданных
 */
export abstract class BaseMetadataExtractor {
  /**
   * Извлечь метаданные из файла
   * @param file - Файл книги
   * @param options - Опции извлечения
   */
  abstract extract(file: File, options?: ExtractOptions): Promise<BookMetadata>;

  /**
   * Очистить текст от HTML/XML тегов (работает и в Node.js, и в браузере)
   */
  protected stripTags(html: string): string {
    if (!html) return '';
    return html
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Нормализовать имя автора (Фамилия Имя Отчество -> Имя Фамилия)
   */
  protected normalizeAuthorName(author: string): string {
    const parts = author.trim().split(/\s+/);
    if (parts.length >= 2) {
      // Если начинается с фамилии (заглавная буква + остальные строчные)
      if (parts[0].length > 1 && parts[0][0] === parts[0][0].toUpperCase() && parts[0].slice(1) === parts[0].slice(1).toLowerCase()) {
        return `${parts.slice(1).join(' ')} ${parts[0]}`;
      }
    }
    return author.trim();
  }

  /**
   * Разделить строку авторов на массив (разделители: запятая, &)
   */
  protected splitAuthors(authorsStr: string): string[] {
    if (!authorsStr) return [];
    return authorsStr
      .split(/[,&]/)
      .map(a => a.trim())
      .filter(a => a.length > 0);
  }

  /**
   * Parse дату из различных форматов
   */
  protected parseDate(dateStr: string): string | undefined {
    if (!dateStr) return undefined;
    
    // Попытка распарсить ISO формат
    const date = new Date(dateStr);
    if (!isNaN(date.getTime())) {
      return date.toISOString().split('T')[0];
    }
    
    // Попытка найти год
    const yearMatch = dateStr.match(/\b(19|20)\d{2}\b/);
    if (yearMatch) {
      return yearMatch[0];
    }
    
    return dateStr;
  }
}
