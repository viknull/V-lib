import { BaseMetadataExtractor, BookMetadata } from './BaseExtractor';

/**
 * Экстрактор метаданных для формата PDF
 * Использует pdfjs-dist (legacy build) — работает и в Node.js, и в браузере
 */
export class PdfExtractor extends BaseMetadataExtractor {
  async extract(file: File): Promise<BookMetadata> {
    try {
      const pdfjsLib = await this.loadPdfJs();

      const arrayBuffer = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({
        data: new Uint8Array(arrayBuffer),
        useWorkerFetch: false,
        isEvalSupported: false,
        disableFontFace: true,
      }).promise;

      const metadata = await pdf.getMetadata();
      const info = (metadata.info as Record<string, string>) || {};
      const xmpMetadata = metadata.metadata as any;

      // Извлечь текст с первых страниц для аннотации
      const firstPageText = await this.extractFirstPageText(pdf, 2);

      // Извлечь обложку (только в браузере, в Node.js пропускаем)
      const coverImage = await this.extractCover(pdf, pdfjsLib);

      return {
        title: info.Title || this.extractTitleFromText(firstPageText) || file.name.replace(/\.[^/.]+$/, ''),
        authors: this.splitAuthors(info.Author || ''),
        genres: this.extractGenres(info.Subject || '', xmpMetadata),
        description: this.extractDescription(info, firstPageText),
        date: this.parsePdfDate(info.CreationDate || info.ModDate || ''),
        language: info.Language || 'ru',
        publisher: info.Producer || '',
        tags: this.extractTags(info.Keywords || ''),
        coverImage,
        subjects: this.extractGenres(info.Subject || '', xmpMetadata),
        pageCount: pdf.numPages,
        fileSize: file.size,
      };
    } catch (error) {
      console.error('PDF extraction error:', error);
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

  /**
   * Загрузить pdfjs-dist (legacy build — поддерживает и Node.js, и браузер)
   */
  private async loadPdfJs(): Promise<any> {
    const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs' as any);

    // В Node.js отключаем воркер
    if (typeof window === 'undefined') {
      pdfjsLib.GlobalWorkerOptions.workerSrc = '';
    } else if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
      // В браузере подключаем воркер из той же папки
      pdfjsLib.GlobalWorkerOptions.workerSrc =
        new URL('pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url).toString();
    }

    return pdfjsLib;
  }

  /**
   * Извлечь текст с первых страниц
   */
  private async extractFirstPageText(pdf: any, maxPages: number): Promise<string> {
    const pagesToRead = Math.min(pdf.numPages, maxPages);
    let text = '';

    for (let i = 1; i <= pagesToRead; i++) {
      try {
        const page = await pdf.getPage(i);
        const textContent = await page.getTextContent();
        const pageText = textContent.items.map((item: any) => item.str).join(' ');
        text += pageText + '\n';
      } catch {
        break;
      }
    }

    return text;
  }

  /**
   * Извлечь название из текста первой страницы
   */
  private extractTitleFromText(text: string): string {
    const lines = text.split('\n').filter(line => line.trim().length > 0);

    const titlePatterns = [
      /название[:\s]+(.+)/i,
      /title[:\s]+(.+)/i,
      /^([А-ЯA-Z][а-яa-z\s]{3,50})$/,
    ];

    for (const pattern of titlePatterns) {
      const match = text.match(pattern);
      if (match && match[1]) {
        return match[1].trim().substring(0, 200);
      }
    }

    return lines[0]?.substring(0, 200) || '';
  }

  /**
   * Извлечь жанры из Subject и XMP
   */
  private extractGenres(subject: string, xmpMetadata: any): string[] {
    const genres: string[] = [];

    if (subject) {
      genres.push(...this.splitAuthors(subject));
    }

    if (xmpMetadata) {
      try {
        const xmpSubjects = xmpMetadata.getAll('dc:subject');
        if (xmpSubjects) {
          genres.push(...xmpSubjects);
        }
      } catch {}
    }

    return genres;
  }

  /**
   * Извлечь описание
   */
  private extractDescription(info: Record<string, string>, firstPageText: string): string {
    if (info.Subject) {
      return info.Subject;
    }

    const annotationPatterns = [
      /аннотация[:\s]*([\s\S]{10,500}?)(?:\n\n|$)/i,
      /описание[:\s]*([\s\S]{10,500}?)(?:\n\n|$)/i,
      /введение[:\s]*([\s\S]{10,500}?)(?:\n\n|$)/i,
    ];

    for (const pattern of annotationPatterns) {
      const match = firstPageText.match(pattern);
      if (match && match[1]) {
        return this.stripTags(match[1].trim());
      }
    }

    return '';
  }

  /**
   * Извлечь теги из Keywords
   */
  private extractTags(keywords: string): string[] {
    if (!keywords) return [];
    return keywords
      .split(/[;,]/)
      .map(k => k.trim().toLowerCase())
      .filter(k => k.length > 0);
  }

  /**
   * Распарсить PDF-дату формата D:YYYYMMDDHHmmSSOHH'mm'
   */
  private parsePdfDate(dateStr: string): string | undefined {
    if (!dateStr) return undefined;

    // PDF формат: D:20230512143000+03'00'
    const pdfDateMatch = dateStr.match(/^D:(\d{4})(\d{2})?(\d{2})?/);
    if (pdfDateMatch) {
      const [, year, month = '01', day = '01'] = pdfDateMatch;
      return `${year}-${month}-${day}`;
    }

    return this.parseDate(dateStr);
  }

  /**
   * Извлечь обложку (только в браузере — в Node.js нет canvas API)
   */
  private async extractCover(pdf: any, pdfjsLib: any): Promise<Blob | undefined> {
    if (typeof document === 'undefined') {
      return undefined; // Node.js — canvas недоступен
    }

    try {
      const page = await pdf.getPage(1);
      const viewport = page.getViewport({ scale: 0.5 });

      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return undefined;

      await page.render({ canvasContext: ctx, viewport }).promise;

      return new Promise<Blob | undefined>((resolve) => {
        canvas.toBlob((blob) => resolve(blob || undefined), 'image/jpeg', 0.8);
      });
    } catch {
      return undefined;
    }
  }
}
