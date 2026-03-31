import { BaseMetadataExtractor, BookMetadata } from './BaseExtractor';
import { makeZipLoader } from '@/utils/zipLoader';

/**
 * Экстрактор метаданных для формата EPUB
 * EPUB — это ZIP-архив с XML-файлами (стандарт Dublin Core)
 */
export class EpubExtractor extends BaseMetadataExtractor {
  async extract(file: File): Promise<BookMetadata> {
    try {
      const loader = await makeZipLoader(file);
      const entries = loader.entries;

      // Найти файл content.opf (содержит метаданные)
      const opfEntry = entries.find(e => e.filename.endsWith('.opf'));
      if (!opfEntry) {
        throw new Error('OPF file not found in EPUB');
      }

      // Директория, в которой лежит .opf — нужна для разрешения относительных путей
      const opfDir = opfEntry.filename.includes('/')
        ? opfEntry.filename.substring(0, opfEntry.filename.lastIndexOf('/') + 1)
        : '';

      // Прочитать OPF файл
      const opfContent = await loader.loadText(opfEntry.filename);
      if (!opfContent) {
        throw new Error('Failed to read OPF file');
      }

      // Парсинг XML
      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(opfContent, 'application/xml');

      // Извлечь метаданные Dublin Core
      const dc = this.extractDublinCore(xmlDoc);
      
      // Извлечь обложку
      const coverImage = await this.extractCover(loader, xmlDoc, opfDir);

      // Извлечь TOC для подсчёта страниц/секций
      const pageCount = await this.countSections(loader, xmlDoc);

      return {
        title: dc.title || file.name.replace(/\.[^/.]+$/, ''),
        authors: dc.creators,
        genres: dc.subjects,
        description: this.stripTags(dc.description),
        date: this.parseDate(dc.date),
        language: dc.language || 'ru',
        publisher: dc.publisher,
        series: dc.series,
        seriesIndex: dc.seriesIndex,
        tags: dc.subjects, // Subjects как теги
        coverImage,
        subjects: dc.subjects,
        pageCount,
        fileSize: file.size,
      };
    } catch (error) {
      console.error('EPUB extraction error:', error);
      throw error;
    }
  }

  /**
   * Извлечь метаданные Dublin Core из OPF
   */
  private extractDublinCore(xmlDoc: XMLDocument): {
    title: string;
    creators: string[];
    subjects: string[];
    description: string;
    date: string;
    language: string;
    publisher: string;
    series: string;
    seriesIndex: number | undefined;
  } {
    const metadata = xmlDoc.getElementsByTagName('metadata')[0];
    if (!metadata) {
      return {
        title: '',
        creators: [],
        subjects: [],
        description: '',
        date: '',
        language: '',
        publisher: '',
        series: '',
        seriesIndex: undefined,
      };
    }

    // Helper для получения значения тега
    const getTagValue = (tagName: string): string => {
      const elements = metadata.getElementsByTagName(tagName);
      return elements[0]?.textContent || '';
    };

    // Helper для получения всех значений тега
    const getAllTagValues = (tagName: string): string[] => {
      const elements = metadata.getElementsByTagName(tagName);
      return Array.from(elements).map(e => e.textContent || '').filter(Boolean);
    };

    // Извлечь с учётом пространств имён
    const getDcTag = (name: string): string => {
      // Пробуем разные пространства имён
      const dcTags = [
        metadata.getElementsByTagName(`dc:${name}`),
        metadata.getElementsByTagName(name),
      ];
      
      for (const tagList of dcTags) {
        if (tagList.length > 0 && tagList[0].textContent) {
          return tagList[0].textContent!;
        }
      }
      return '';
    };

    const getDcTags = (name: string): string[] => {
      const dcTags = [
        metadata.getElementsByTagName(`dc:${name}`),
        metadata.getElementsByTagName(name),
      ];
      
      const results: string[] = [];
      for (const tagList of dcTags) {
        for (const tag of Array.from(tagList)) {
          if (tag.textContent) {
            results.push(tag.textContent);
          }
        }
      }
      return results;
    };

    // Series из meta tags
    let series = '';
    let seriesIndex: number | undefined;
    
    const metaTags = metadata.getElementsByTagName('meta');
    for (const meta of Array.from(metaTags)) {
      const name = meta.getAttribute('name') || '';
      const content = meta.getAttribute('content') || '';
      
      if (name === 'calibre:series') {
        series = content;
      } else if (name === 'calibre:series_index') {
        seriesIndex = parseFloat(content) || undefined;
      }
    }

    return {
      title: getDcTag('title'),
      creators: getDcTags('creator'),
      subjects: getDcTags('subject'),
      description: getDcTag('description'),
      date: getDcTag('date'),
      language: getDcTag('language'),
      publisher: getDcTag('publisher'),
      series,
      seriesIndex,
    };
  }

  /**
   * Извлечь обложку из EPUB
   */
  private async extractCover(loader: any, xmlDoc: XMLDocument, opfDir: string = ''): Promise<Blob | undefined> {
    const metadata = xmlDoc.getElementsByTagName('metadata')[0];
    if (!metadata) return undefined;

    // Поиск обложки через meta tag
    const metaTags = metadata.getElementsByTagName('meta');
    let coverHref: string | null = null;

    for (const meta of Array.from(metaTags)) {
      const name = meta.getAttribute('name') || meta.getAttribute('content');
      if (name === 'cover') {
        coverHref = meta.getAttribute('content');
        break;
      }
    }

    // Если не найдено, ищем через manifest item с properties="cover-image"
    if (!coverHref) {
      const manifest = xmlDoc.getElementsByTagName('manifest')[0];
      if (manifest) {
        const items = manifest.getElementsByTagName('item');
        for (const item of Array.from(items)) {
          const properties = item.getAttribute('properties') || '';
          if (properties.includes('cover-image')) {
            coverHref = item.getAttribute('href');
            break;
          }
        }
      }
    }

    // Если coverHref это ID, нужно найти соответствующий href в manifest
    if (coverHref) {
      const manifest = xmlDoc.getElementsByTagName('manifest')[0];
      if (manifest) {
        const items = manifest.getElementsByTagName('item');
        for (const item of Array.from(items)) {
          if (item.getAttribute('id') === coverHref) {
            coverHref = item.getAttribute('href');
            break;
          }
        }
      }
    }

    if (!coverHref) return undefined;

    // Загрузить обложку
    try {
      // Путь к обложке разрешается относительно директории .opf файла
      const coverPath = this.resolvePath(coverHref, opfDir);
      const blob = await loader.loadBlob(coverPath, 'image/jpeg');
      return blob || undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Подсчитать количество секций/глав для оценки размера
   */
  private async countSections(loader: any, xmlDoc: XMLDocument): Promise<number> {
    const spine = xmlDoc.getElementsByTagName('spine')[0];
    if (!spine) return 1;

    const itemrefs = spine.getElementsByTagName('itemref');
    return itemrefs.length;
  }

  /**
   * Разрешить путь к ресурсу относительно директории .opf файла
   */
  private resolvePath(href: string, opfDir: string = ''): string {
    // Абсолютный путь — убираем ведущий слэш
    if (href.startsWith('/')) {
      return href.replace(/^\/+/, '');
    }
    // Относительный путь — добавляем директорию .opf
    return (opfDir + href).replace(/\/\.\//g, '/');
  }
}
