import { BaseMetadataExtractor, BookMetadata, ExtractOptions } from './BaseExtractor';
import { parseFilename } from './filenameParser';
import { isMeaningfulTitle, resolveTitle } from './titleResolver';
import { runtimeChildPath, runtimeFileExists } from '@/libs/runtimeFileAccess';
import { extractVerifiedIsbn } from './isbn';


/** Измеряет время async-операции и возвращает { result, ms }. Не логирует — timing собирается в extract(). */
async function timed<T>(fn: () => Promise<T>): Promise<{ result: T; ms: number }> {
  const t0 = performance.now();
  const result = await fn();
  return { result, ms: performance.now() - t0 };
}

/**
 * Экстрактор метаданных для формата PDF
 * Использует pdfjs-dist (legacy build) — работает и в Node.js, и в браузере
 * Обложка в Node.js извлекается через XObject images (без Canvas, без WASM)
 */
export class PdfExtractor extends BaseMetadataExtractor {
  /** Кэш для pdfjs-библиотеки — не загружать повторно при каждом вызове */
  private static pdfjsCache: any = null;
  private static rejectionGuardInstalled = false;
  private static debugLogging = false;
  private static readonly ignoredPdfRejectionFragments = [
    'XRefEntryException',
    'XRef entry',
    'FormatError',
    'Illegal character',
  ];

  async extract(file: File, options?: ExtractOptions): Promise<BookMetadata> {
    const t0 = performance.now();
    const fileName = file.name;
    const debug = options?.debug === true;
    PdfExtractor.debugLogging = debug;
    this.ensureRejectionGuard();
    const profile = options?.profile ?? 'interactive';

    try {
      // 1. Загрузка pdfjs-библиотеки (кэшируется после первого вызова)
      const pdfjsLib = await this.loadPdfJs();

      // 2. Чтение файла в ArrayBuffer
      const pdfData = options?.buffer
        ? new Uint8Array(options.buffer)
        : new Uint8Array(await file.arrayBuffer());

      // 3. Парсинг PDF документа
      const { result: pdf, ms: tParse } = await timed(async () => {
        const loadingTask = pdfjsLib.getDocument({
          data: pdfData,
          useWorkerFetch: false,
          isEvalSupported: false,
          disableFontFace: true,
          useSystemFonts: true,
          stopAtErrors: true,
        });
        loadingTask.promise.catch(() => {});
        return loadingTask.promise;
      });

      // 4. Получение метаданных
      const { result: metaResult, ms: tMeta } = await timed(async () => {
        const meta = await pdf.getMetadata();
        const inf = (meta.info as Record<string, string>) || {};
        return { info: inf, xmpMetadata: meta.metadata as any };
      });
      const { info, xmpMetadata } = metaResult;

      // XMP-поля как приоритетные источники
      const xmpTitle = this.getXmpString(xmpMetadata, 'dc:title');
      const xmpAuthors = this.getXmpArray(xmpMetadata, 'dc:creator');
      const xmpDescription = this.getXmpString(xmpMetadata, 'dc:description');
      const xmpPublisher = this.getXmpArray(xmpMetadata, 'dc:publisher')[0] || '';
      const xmpIdentifiers = this.getXmpArray(xmpMetadata, 'dc:identifier');
      const xmpDate = this.getXmpString(xmpMetadata, 'xmp:CreateDate')
        || this.getXmpString(xmpMetadata, 'dc:date')
        || this.getXmpString(xmpMetadata, 'xmp:MetadataDate');

      // Декодируем CP1251 hex-строки (pdfjs возвращает <HEXHEX> для PDFDocEncoding/CP1251)
      const decodedTitle = this.decodePdfString(info.Title || '');
      const decodedAuthor = this.decodePdfString(info.Author || '');
      // Отфильтровываем случаи когда декодированная строка оказалась именем файла
      const cleanInfoTitle = decodedTitle && !this.isFilenameString(decodedTitle) ? decodedTitle : '';
      const cleanInfoAuthor = decodedAuthor && !this.isFilenameString(decodedAuthor) ? decodedAuthor : '';

      // 5 + 6. Параллельное извлечение текста и обложки
      const needsTextForTitle = !(isMeaningfulTitle(cleanInfoTitle) || isMeaningfulTitle(xmpTitle));
      const needsTextForDescription = profile !== 'import-fast' && !xmpDescription;
      const needsText = profile !== 'import-fast'
        ? (needsTextForTitle || needsTextForDescription)
        : needsTextForTitle;
      const maxPages = options?.maxTextPages
        ?? (needsTextForDescription ? 3 : 1);

      // Определяем нужно ли извлекать обложку в Node.js
      const baseName = fileName.replace(/\.[^/.]+$/, '');
      const existingCoverFile = !options?.skipCover && typeof document === 'undefined' && options?.coversPath
        ? this._resolveCoverFile(baseName, options.coversPath)
        : null;
      const allowCoverExtraction = profile !== 'import-fast';
      const needsCoverExtract = allowCoverExtraction && !options?.skipCover && typeof document === 'undefined' && !existingCoverFile;
      const needsBrowserCover = !options?.skipCover && typeof document !== 'undefined';

      const [textTimedResult, coverTimedResult] = await Promise.all([
        needsText
          ? timed(() => this.extractFirstPageText(pdf, maxPages))
          : Promise.resolve(null),
        needsCoverExtract
          ? timed(() => this.extractCoverNodeJs(pdf, fileName, options?.maxCoverPages))
          : needsBrowserCover
            ? timed(() => this.extractCover(pdf, pdfjsLib, fileName))
            : Promise.resolve(null),
      ]);

      const firstPageText = textTimedResult?.result ?? '';
      const tText = textTimedResult?.ms ?? 0;

      let coverImage: Blob | undefined;
      let coverFileName: string | undefined;
      let coverSavedPath: string | undefined;
      let tCover = 0;

      if (existingCoverFile) {
        coverFileName = baseName + '.jpg';
        coverSavedPath = existingCoverFile;
      } else if (needsCoverExtract && coverTimedResult) {
        tCover = coverTimedResult.ms;
        const coverResult = coverTimedResult.result as { buffer: Buffer | undefined; coverFileName: string | undefined };
        if (coverResult.buffer) {
          coverFileName = coverResult.coverFileName;
          const savedPath = this._saveCoverToDisk(coverResult.buffer, coverResult.coverFileName!, options?.coversPath);
          if (savedPath) {
            coverSavedPath = savedPath;
            coverImage = new Blob([new Uint8Array(coverResult.buffer)], { type: 'image/jpeg' });
          }
        }
      } else if (needsBrowserCover && coverTimedResult) {
        tCover = coverTimedResult.ms;
        const coverResult = coverTimedResult.result as { blob: Blob | undefined; coverFileName: string | undefined };
        coverImage = coverResult.blob;
        coverFileName = coverResult.coverFileName;
      }

      // 7. Формирование результата
      const filenameStem = fileName.replace(/\.[^/.]+$/, '');
      const filenameInfo = parseFilename(filenameStem);

      const filenameFallback = filenameInfo.title
        || filenameStem.replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ').trim();

      const textTitle = this.extractTitleFromText(firstPageText);
      const resolvedTitle = resolveTitle([
        { source: 'pdf-xmp', value: xmpTitle },
        { source: 'pdf-info', value: cleanInfoTitle },
        { source: 'pdf-text', value: textTitle },
        { source: 'filename', value: filenameStem },
      ], {
        filePath: options?.filePath,
        fallbackTitle: filenameFallback,
      });
      const title = resolvedTitle.title;

      // XMP dc:creator[] приоритетнее info.Author: XMP — массив с правильным разбиением
      const rawAuthors = xmpAuthors.length > 0 ? xmpAuthors.join('; ') : cleanInfoAuthor;
      const authors = this.splitPdfAuthors(rawAuthors || filenameInfo.author || '');

      const genres = this.extractGenres(info.Subject || '', xmpMetadata);
      const description = xmpDescription || this.extractDescriptionFromText(firstPageText);
      const date = this.parsePdfDate(info.CreationDate || info.ModDate || xmpDate || '');
      const isbn = extractVerifiedIsbn([info.Subject, info.Keywords, ...xmpIdentifiers, firstPageText]);
      const tags = this.extractTags(info.Keywords || '');
      const publisher = this.extractPublisher(info, xmpPublisher);
      const language = info.Language || this.detectLanguageFromText(firstPageText) || '';

      const totalTime = performance.now() - t0;

      // Сводная строка timings
      if (debug) {
        const timeParts = [
          `parse:${tParse.toFixed(0)}ms`,
          `meta:${tMeta.toFixed(0)}ms`,
          ...(tText ? [`text:${tText.toFixed(0)}ms`] : []),
          ...(tCover ? [`cover:${tCover.toFixed(0)}ms`] : []),
          `total:${totalTime.toFixed(0)}ms`,
        ];
        console.log(`[PDF] ${fileName} (${(file.size / 1024).toFixed(0)}KB, ${pdf.numPages}p) — ${timeParts.join(' ')}`);

        const coverTag = coverFileName ? 'cover:✓' : 'cover:✗';
        const authorTag = authors.length ? authors[0] + (authors.length > 1 ? ` +${authors.length - 1}` : '') : '—';
        console.log(`[PDF] → "${title}" | ${authorTag} | ${date || '—'} | ${language} | ${coverTag}`);
      }

      return {
        title,
        authors,
        genres,
        description,
        date,
        isbn,
        language,
        publisher,
        tags,
        coverImage,
        coverFileName,
        coverSavedPath,
        subjects: genres,
        pageCount: pdf.numPages,
        fileSize: file.size,
      };
    } catch (error) {
      console.error(`[PDF] ❌ ${fileName} (${(performance.now() - t0).toFixed(0)}ms):`, error);
      return {
        title: fileName.replace(/\.[^/.]+$/, ''),
        authors: [],
        genres: [],
        description: '',
        language: '',
        fileSize: file.size,
      };
    }
  }

  private ensureRejectionGuard(): void {
    if (PdfExtractor.rejectionGuardInstalled || typeof process === 'undefined') return;
    process.on('unhandledRejection', (reason: unknown) => {
      const msg = String(reason);
      if (PdfExtractor.ignoredPdfRejectionFragments.some((part) => msg.includes(part))) {
        return;
      }
      if (PdfExtractor.debugLogging) {
        console.warn('[PDF] Unexpected unhandled rejection:', reason);
      }
    });
    PdfExtractor.rejectionGuardInstalled = true;
  }

  /**
   * Загрузить pdfjs-dist (legacy build — поддерживает и Node.js, и браузер)
   * Использует кэш для избежания повторной загрузки библиотеки
   */
  private async loadPdfJs(): Promise<any> {
    if (PdfExtractor.pdfjsCache) return PdfExtractor.pdfjsCache;

    const t0 = performance.now();
    const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs' as any);

    if (typeof window === 'undefined') {
      // Node.js: настраиваем worker (без Canvas, без WASM для JPEG2000)
      if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
        const { createRequire } = await import('module');
        const { dirname, join } = await import('path');
        const req = createRequire(import.meta.url);
        const pkgPath = req.resolve('pdfjs-dist/package.json');
        const pkgDir = dirname(pkgPath);
        pdfjsLib.GlobalWorkerOptions.workerSrc = join(pkgDir, 'legacy', 'build', 'pdf.worker.mjs');
      }
    } else if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
      pdfjsLib.GlobalWorkerOptions.workerSrc =
        new URL('pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url).toString();
    }

    PdfExtractor.pdfjsCache = pdfjsLib;
    if (PdfExtractor.debugLogging) {
      console.log(`[PDF] pdfjs инициализирован за ${(performance.now() - t0).toFixed(0)}ms`);
    }
    return pdfjsLib;
  }

  /**
   * Извлечь текст с первых страниц
   */
  private async extractFirstPageText(pdf: any, maxPages: number): Promise<string> {
    const pagesToRead = Math.min(pdf.numPages, maxPages);

    const pageTexts = await Promise.all(
      Array.from({ length: pagesToRead }, (_, i) => i + 1).map(async (i) => {
        try {
          const page = await pdf.getPage(i);
          const textContent = await page.getTextContent();
          return textContent.items.map((item: any) => item.str).join(' ');
        } catch {
          return '';
        }
      })
    );

    return pageTexts.join('\n');
  }

  /**
   * Паттерны рекламных водяных знаков (Telegram-каналы, пиратские агрегаторы).
   * Применяются при извлечении title и description из текста.
   */
  private static readonly WATERMARK_PATTERNS = [
    /\btlgm\b/i,
    /\bt\.me\//i,
    /@[a-z_]{3,}/i,
    /\btelega(?:\.in)?\b/i,
    /\bit_boooks?\b/i,
    /\bflibusta\b/i,
    /\bravesli\b/i,
  ];

  private containsWatermark(s: string): boolean {
    return PdfExtractor.WATERMARK_PATTERNS.some(p => p.test(s));
  }

  /**
   * Извлечь серию/коллекцию из пути к файлу.
   * Ищет родительские директории с признаками серии (ключевые слова, годы в скобках).
   * Авторские поддиректории добавляются только если уже найдена серия.
   */
  private extractSeriesFromPath(filePath: string): string | undefined {
    if (!filePath) return undefined;
    const parts = filePath.replace(/\\/g, '/').split('/').filter(p => p.length > 0);
    if (parts.length < 3) return undefined;

    // Берём до 4 родительских директорий перед именем файла
    const dirs = parts.slice(Math.max(0, parts.length - 5), parts.length - 1);

    const seriesParts: string[] = [];
    for (const dir of dirs) {
      if (dir.length < 3) continue;
      if (/^[a-zA-Z]:?$/.test(dir)) continue;
      // Пропускаем типичные системные/общие директории
      if (/^(books?|lib|library|downloads?|documents?|data|files?|uploads?|tmp|temp|src|dist|public|static|home|users?|var|opt|mnt|media|volumes?)$/i.test(dir)) continue;

      // Директория выглядит как серия/коллекция
      const isSeriesLike =
        /серия|series|сборник|коллекция|collection|подбор|собрание/i.test(dir) ||
        /\[\d{4}/.test(dir) ||
        /\(\d{4}/.test(dir) ||
        /\[\d+\s+(книг|book)/i.test(dir);

      // Авторская поддиректория внутри серии: "Эйнштейн А.", "Толстой Л.Н."
      const isAuthorFolder = /^[А-ЯA-Z][а-яa-z]+\s+[А-ЯA-Z]\.?(\s|$)/.test(dir) && dir.length < 40;

      if (isSeriesLike || (seriesParts.length > 0 && isAuthorFolder)) {
        seriesParts.push(dir);
      }
    }

    return seriesParts.length > 0 ? seriesParts.join('; ') : undefined;
  }

  /**
   * Извлечь название из текста первой страницы.
   * Приоритет: явные паттерны «Название:», потом первая пригодная строка.
   * Пропускает строки с водяными знаками и нечитаемые OCR-артефакты.
   */
  private extractTitleFromText(text: string): string {
    const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 1);

    // Явные паттерны «Название: ...»
    const titlePatterns = [
      /название[:\s]+(.+)/i,
      /title[:\s]+(.+)/i,
    ];
    for (const pattern of titlePatterns) {
      const match = text.match(pattern);
      if (match?.[1]) {
        const candidate = match[1].trim().substring(0, 100);
        if (isMeaningfulTitle(candidate) && !this.containsWatermark(candidate)) {
          return candidate;
        }
      }
    }

    // Text extracted from a PDF page is usually a flattened fragment of
    // headings, navigation and OCR. It is not a title unless explicitly
    // labelled; the filename is a safer fallback for bulk import.
    return '';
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
   * Извлечь описание из текста (аннотация, abstract и т.д.).
   * Ищет паттерны на русском и английском, на страницах 1-3.
   * Subject field НЕ используется — он содержит категории, а не описание.
   */
  private extractDescriptionFromText(firstPageText: string): string {
    const annotationPatterns = [
      // Русские паттерны
      /аннотация[:\s]*([\s\S]{10,600}?)(?:\n\n|\n[А-ЯA-Z]|$)/i,
      /описание[:\s]*([\s\S]{10,600}?)(?:\n\n|\n[А-ЯA-Z]|$)/i,
      /краткое\s+содержание[:\s]*([\s\S]{10,600}?)(?:\n\n|\n[А-ЯA-Z]|$)/i,
      /введение[:\s]*([\s\S]{10,400}?)(?:\n\n|\n[А-ЯA-Z]|$)/i,
      // Английские паттерны
      /abstract[:\s]*([\s\S]{20,600}?)(?:\n\n|\n[A-Z]|$)/i,
      /summary[:\s]*([\s\S]{20,600}?)(?:\n\n|\n[A-Z]|$)/i,
      /overview[:\s]*([\s\S]{20,600}?)(?:\n\n|\n[A-Z]|$)/i,
      /about\s+this\s+book[:\s]*([\s\S]{20,600}?)(?:\n\n|\n[A-Z]|$)/i,
      /description[:\s]*([\s\S]{20,600}?)(?:\n\n|\n[A-Z]|$)/i,
    ];

    for (const pattern of annotationPatterns) {
      const match = firstPageText.match(pattern);
      if (match && match[1]) {
        const cleaned = this.stripTags(match[1].trim());
        if (cleaned.length >= 20 && !this.containsWatermark(cleaned)) return cleaned;
      }
    }

    return '';
  }

  /**
   * Извлечь теги из Keywords.
   * Нормализует: дедупликация, lowercase, обрезка длинных фраз (>5 слов — не тег).
   */
  private extractTags(keywords: string): string[] {
    if (!keywords) return [];
    const seen = new Set<string>();
    return keywords
      .split(/[;,]/)
      .map(k => k.trim().toLowerCase())
      .filter(k => {
        if (k.length === 0 || k.length > 60) return false;
        // Слишком длинные фразы — не теги
        if (k.split(/\s+/).length > 5) return false;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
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
   * Извлечь обложку (только в браузере — DOM canvas API)
   * Возвращает Blob и имя файла для сохранения (имя книги + .jpg)
   */
  private async extractCover(pdf: any, pdfjsLib: any, fileName: string): Promise<{ blob: Blob | undefined; coverFileName: string | undefined }> {
    if (typeof document === 'undefined') {
      if (PdfExtractor.debugLogging) {
        console.log('[PDF]     extractCover: пропущено — Node.js (используйте extractCoverNodeJs)');
      }
      return { blob: undefined, coverFileName: undefined };
    }

    try {
      const page = await pdf.getPage(1);
      const viewport = page.getViewport({ scale: 0.3 });

      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        if (PdfExtractor.debugLogging) {
          console.log('[PDF]     extractCover: не удалось получить canvas context');
        }
        return { blob: undefined, coverFileName: undefined };
      }

      await page.render({ canvasContext: ctx, viewport }).promise;

      const baseName = fileName.replace(/\.[^/.]+$/, '');
      const coverFileName = `${baseName}.jpg`;

      const blob = await new Promise<Blob | undefined>((resolve) => {
        canvas.toBlob((blob) => resolve(blob || undefined), 'image/jpeg', 0.8);
      });

      if (!blob && PdfExtractor.debugLogging) {
        console.log('[PDF]     extractCover: canvas.toBlob вернул null');
      }

      return { blob, coverFileName: blob ? coverFileName : undefined };
    } catch (err) {
      if (PdfExtractor.debugLogging) {
        console.log(`[PDF]     extractCover: ошибка — ${err}`);
      }
      return { blob: undefined, coverFileName: undefined };
    }
  }

  /**
   * Извлечь обложку в Node.js — через XObject-изображения страницы 1 → sharp → JPEG
   * БЕЗ Canvas, БЕЗ WASM для JPEG2000 (pdfjs использует JS-декодер).
   *
   * Принимает уже открытый pdf-документ — повторный парсинг файла не нужен.
   *
   * Алгоритм:
   * 1. getOperatorList() — получить все операторы рендеринга страницы
   * 2. Найти paintImageXObject / paintJpegXObject
   * 3. page.objs.get(objId) — получить уже декодированные пиксели
   * 4. Взять самое большое изображение (площадь > 100K для отсева иконок)
   * 5. sharp(raw) → resize → JPEG
   */
  private async extractCoverNodeJs(
    pdf: any,
    fileName: string,
    maxCoverPages?: number,
  ): Promise<{ buffer: Buffer | undefined; coverFileName: string | undefined }> {
    try {
      const { default: sharp } = await import('sharp');
      const pdfjsLib = await this.loadPdfJs();

      const OPS = pdfjsLib.OPS;
      const MIN_AREA = 100_000; // ~316x316 — минимальная площадь для обложки
      const maxPagesToScan = Math.min(pdf.numPages, maxCoverPages ?? 1);

      type ImgData = { data: Uint8ClampedArray | Uint8Array; width: number; height: number; kind?: number };

      // Параллельный скан страниц 1..3: getPage + getOperatorList запускаются одновременно.
      const pageResults = await Promise.all(
        Array.from({ length: maxPagesToScan }, (_, i) => i + 1).map(async (pageNum) => {
          try {
            const page = await pdf.getPage(pageNum);
            const operatorList = await page.getOperatorList();
            let bestForPage: ImgData | null = null;
            let maxArea = 0;

            for (let i = 0; i < operatorList.fnArray.length; i++) {
              const fn = operatorList.fnArray[i];
              if (
                fn === OPS.paintImageXObject ||
                fn === OPS.paintJpegXObject ||
                fn === OPS.paintImageXObjectRepeat
              ) {
                const [objId] = operatorList.argsArray[i];
                if (!objId) continue;
                try {
                  let imgData = page.objs.get(objId);
                  if (!imgData?.data) {
                    try { imgData = page.commonObjs.get(objId); } catch { /* not in commonObjs */ }
                  }
                  if (imgData?.data && imgData.width && imgData.height) {
                    const area = imgData.width * imgData.height;
                    if (area > MIN_AREA && area > maxArea) {
                      maxArea = area;
                      bestForPage = imgData;
                    }
                  }
                } catch { /* пропускаем битые объекты */ }
              }
            }
            return { pageNum, bestImage: bestForPage };
          } catch {
            return { pageNum, bestImage: null };
          }
        })
      );

      // Берём первую страницу (по номеру) с подходящим изображением
      const found = pageResults
        .filter(r => r.bestImage !== null)
        .sort((a, b) => a.pageNum - b.pageNum)[0];

      if (!found) {
        return { buffer: undefined, coverFileName: undefined };
      }

      const img = found.bestImage as ImgData;

      // Определяем количество каналов по kind
      // kind: 0=unknown, 1=RGBA, 2=RGB, 3=Grayscale (зависит от версии pdfjs)
      let channels = 4; // RGBA по умолчанию
      if (img.kind !== undefined) {
        if (img.kind === 2) channels = 3;       // RGB
        else if (img.kind === 3 || img.kind === 4) channels = 1;  // Gray
        else if (img.kind === 1) channels = 4;  // RGBA
      }

      // Проверка согласованности размера данных
      const expectedSize = img.width * img.height * channels;
      const actualSize = img.data.length;
      if (Math.abs(actualSize - expectedSize) > expectedSize * 0.1) {
        // Попытка автокоррекции каналов
        const ratio = actualSize / (img.width * img.height);
        const rounded = Math.round(ratio);
        if (rounded >= 1 && rounded <= 4) channels = rounded;
      }

      const jpegBuffer = await sharp(img.data, {
        raw: {
          width: img.width,
          height: img.height,
          channels: channels as 1 | 2 | 3 | 4,
        },
      })
        .resize(800, 1200, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 88, progressive: true })
        .toBuffer();

      const baseName = fileName.replace(/\.[^/.]+$/, '');
      const coverFileName = `${baseName}.jpg`;

      return { buffer: jpegBuffer, coverFileName };
    } catch (err) {
      console.warn(`[PDF cover] ошибка извлечения: ${err}`);
      return { buffer: undefined, coverFileName: undefined };
    }
  }

  /**
   * Проверить существует ли обложка в coversPath с любым расширением
   */
  private _resolveCoverFile(baseName: string, coversPath: string): string | null {
    for (const ext of ['jpg', 'jpeg', 'png', 'webp']) {
      const filePath = runtimeChildPath(coversPath, `${baseName}.${ext}`);
      if (runtimeFileExists(filePath)) return filePath;
    }
    return null;
  }

  /**
   * Сохранить обложку на диск в coversPath. Возвращает путь или null.
   */
  private _saveCoverToDisk(buffer: Buffer, coverFileName: string, coversPath?: string): string | undefined {
    if (!coversPath) return undefined;

    const { writeFileSync, mkdirSync, existsSync } = require('fs');

    try {
      if (!existsSync(coversPath)) mkdirSync(coversPath, { recursive: true });
      const filePath = runtimeChildPath(coversPath, coverFileName);
      writeFileSync(filePath, buffer);
      return filePath;
    } catch (err) {
      console.warn(`[PDF cover] ошибка сохранения: ${err}`);
      return undefined;
    }
  }

  // ─── CP1251 hex decode ───────────────────────────────────────────────────────

  /**
   * Декодировать PDF-строку в формате <HEXHEX...> (PDFDocEncoding / CP1251 / UTF-16BE).
   * pdfjs возвращает такие строки для документов с русскими именами файлов или
   * метаданными, сохранёнными в CP1251.
   */
  private decodePdfString(s: string): string {
    if (!s || !s.startsWith('<') || !s.endsWith('>')) return s;
    const hex = s.slice(1, -1);
    if (!/^[0-9A-Fa-f]+$/.test(hex) || hex.length % 2 !== 0) return s;

    const buf = Buffer.from(hex, 'hex');

    // UTF-16BE BOM (FE FF)
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
      // Декодируем UTF-16BE: меняем порядок байт → UTF-16LE
      const result: string[] = [];
      for (let i = 2; i + 1 < buf.length; i += 2) {
        const code = (buf[i] << 8) | buf[i + 1];
        if (code !== 0) result.push(String.fromCharCode(code));
      }
      return result.join('');
    }

    // CP1251 (Windows-1251)
    return this.decodeCP1251(buf);
  }

  /**
   * Таблица CP1251 для байт 0x80–0xBF (диапазон 0xC0–0xFF — кириллица А-я, простая формула)
   */
  private static readonly CP1251_MAP: Record<number, number> = {
    0x80: 0x0402, 0x81: 0x0403, 0x82: 0x201A, 0x83: 0x0453,
    0x84: 0x201E, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021,
    0x88: 0x20AC, 0x89: 0x2030, 0x8A: 0x0409, 0x8B: 0x2039,
    0x8C: 0x040A, 0x8D: 0x040C, 0x8E: 0x040B, 0x8F: 0x040F,
    0x90: 0x0452, 0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201C,
    0x94: 0x201D, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014,
    0x99: 0x2122, 0x9A: 0x0459, 0x9B: 0x203A,
    0x9C: 0x045A, 0x9D: 0x045C, 0x9E: 0x045B, 0x9F: 0x045F,
    0xA0: 0x00A0, 0xA1: 0x040E, 0xA2: 0x045E, 0xA3: 0x0408,
    0xA4: 0x00A4, 0xA5: 0x0490, 0xA6: 0x00A6, 0xA7: 0x00A7,
    0xA8: 0x0401, 0xA9: 0x00A9, 0xAA: 0x0404, 0xAB: 0x00AB,
    0xAC: 0x00AC, 0xAD: 0x00AD, 0xAE: 0x00AE, 0xAF: 0x0407,
    0xB0: 0x00B0, 0xB1: 0x00B1, 0xB2: 0x0406, 0xB3: 0x0456,
    0xB4: 0x0491, 0xB5: 0x00B5, 0xB6: 0x00B6, 0xB7: 0x00B7,
    0xB8: 0x0451, 0xB9: 0x2116, 0xBA: 0x0454, 0xBB: 0x00BB,
    0xBC: 0x0458, 0xBD: 0x0405, 0xBE: 0x0455, 0xBF: 0x0457,
  };

  private decodeCP1251(buf: Buffer): string {
    const map = PdfExtractor.CP1251_MAP;
    let result = '';
    for (let i = 0; i < buf.length; i++) {
      const b = buf[i];
      if (b < 0x80) {
        result += String.fromCharCode(b);
      } else if (b >= 0xC0) {
        // Кириллица А(0xC0=0x0410)..я(0xFF=0x044F)
        result += String.fromCharCode(b + 0x0350);
      } else {
        const mapped = map[b];
        result += mapped ? String.fromCharCode(mapped) : '\uFFFD';
      }
    }
    return result;
  }

  /**
   * Проверить, является ли строка именем файла (заканчивается на расширение документа).
   * Используется для отсева декодированных CP1251-строк, которые оказались путём/именем файла.
   */
  private isFilenameString(s: string): boolean {
    return /\.(pdf|djvu|djv|doc|docx|indd|epub|fb2|txt|rtf|mobi|zip|rar|7z|xls|ppt|htm|html)$/i.test(s);
  }

  // ─── XMP helpers ────────────────────────────────────────────────────────────

  /** Безопасно получить одиночное строковое значение из XMP */
  private getXmpString(xmp: any, field: string): string {
    if (!xmp) return '';
    try {
      const val = xmp.get(field);
      return typeof val === 'string' ? val.trim() : '';
    } catch { return ''; }
  }

  /** Безопасно получить массив строк из XMP (для multi-value полей) */
  private getXmpArray(xmp: any, field: string): string[] {
    if (!xmp) return [];
    try {
      const vals = xmp.getAll(field);
      if (Array.isArray(vals)) return vals.filter((v: any) => typeof v === 'string' && v.trim()).map((v: string) => v.trim());
      const single = xmp.get(field);
      return typeof single === 'string' && single.trim() ? [single.trim()] : [];
    } catch { return []; }
  }

  // ─── Publisher extraction ────────────────────────────────────────────────────

  /**
   * PDF-инструменты, которые попадают в Producer/Creator но не являются издателями.
   * Ключевые слова в нижнем регистре — проверяем вхождение подстроки.
   */
  private static readonly PDF_TOOL_KEYWORDS = [
    'adobe', 'acrobat', 'distiller', 'itext', 'ghostscript', 'calibre',
    'abbyy', 'finereader', 'libreoffice', 'openoffice', 'microsoft word',
    'ilovepdf', 'pdf candy', 'foxit', 'nitro pdf', 'mpdf', 'reportlab',
    'aspose', 'wkhtmltopdf', 'scrivener', 'pdftex', 'xetex', 'latex',
    '3-heights', 'tcpdf', 'dompdf', 'bullzip', 'dopdf', 'cutepdf',
    'pdfcreator', 'primo pdf', 'docraptor', 'prince xml', 'pdf-tools',
    'pdf tools', 'pdf library', 'pdf writer', 'pdf printer', 'pdf driver',
    'pdfsharp', 'itextsharp', 'pdfdocument', 'html2pdf', 'pdf2doc',
    'sejda', 'smallpdf', 'pdfescape',
  ];

  private isPdfTool(s: string): boolean {
    const lower = s.toLowerCase();
    return PdfExtractor.PDF_TOOL_KEYWORDS.some(kw => lower.includes(kw));
  }

  /**
   * Извлечь реального издателя.
   * Приоритет: XMP dc:publisher → ничего (Producer/Creator — PDF-инструменты, не издатели).
   */
  private extractPublisher(info: Record<string, string>, xmpPublisher: string): string {
    if (xmpPublisher && !this.isPdfTool(xmpPublisher)) return xmpPublisher;
    // info.Producer и info.Creator — всегда PDF-инструменты, не используем
    return '';
  }

  // ─── Author splitting with translator/editor/junk filtering ─────────────────

  /**
   * Системные имена пользователей и сканеров, которые попадают в поле Author.
   * Проверка — case-insensitive.
   */
  private static readonly JUNK_AUTHORS = new Set([
    'admin', 'administrator', 'администратор', 'user', 'unknown', 'root',
    'nohead', 'scankromsator', 'acer', 'guest', 'owner', 'operator',
    'пользователь', 'андрей', 'user-pict', 'lila-loka', 'anonymous',
    'www.allitebooks.com', 'www.it-ebooks.info', 'www.ebook3000.com',
  ]);

  /**
   * Проверить, является ли строка системным именем пользователя / мусором в поле Author.
   */
  private isJunkAuthor(s: string): boolean {
    const lower = s.toLowerCase().trim();
    // Точное совпадение с известными junk-именами
    if (PdfExtractor.JUNK_AUTHORS.has(lower)) return true;
    // Логин-паттерн: только строчные латинские буквы/цифры/точки, без пробела
    // Например: jhorvat, petrshegolev, laral, umagon, bilyukina.ns
    if (/^[a-z][a-z0-9._]{2,29}$/.test(lower)) return true;
    if (/^ieee\.\d/i.test(lower)) return true;
    if (/^(?:www\.|https?:\/\/|t\.me\/|@)/i.test(lower)) return true;
    // CamelCase-логин без пробелов, явно не ФИО: PopovaOV, ScanKromsator.
    // Требуем ≥3 строчных букв перед вторым заглавным, чтобы не фильтровать Mc/Mac/De имена:
    // McGregor (M+c+G) — 1 строчная → НЕ фильтруется; PopovaOV (P+opova+O+V) — 5 → фильтруется.
    if (/^[A-Z][a-z]{3,}[A-Z][A-Za-z0-9]+$/.test(s) && !s.includes(' ')) return true;
    return false;
  }

  /**
   * Разбить строку авторов PDF на массив, отфильтровав переводчиков, редакторов и junk-имена.
   * Поддерживает разделители: запятая, точка с запятой, &, "и"
   * Точка как разделитель — только перед заглавной буквой (Иванов. Петров).
   */
  private splitPdfAuthors(raw: string): string[] {
    if (!raw.trim()) return [];

    // Удаляем аннотации переводчиков в скобках: [перевод ...], (пер. с англ.)
    let cleaned = raw
      .replace(/\[(?:[^\]]*?(?:перевод|пер\.|translated|translation|trans\.|под\s+ред|редакт|edit(?:ed|or)?|compiled))[^\]]*\]/gi, '')
      .replace(/\((?:[^)]*?(?:перевод|пер\.|translated|translation|trans\.|под\s+ред|редакт|edit(?:ed|or)?|compiled))[^)]*\)/gi, '')
      .trim();

    // Нормализуем точку как разделитель: "Иванов И.И. Петров" — точка после инициала не разделитель
    // Разделитель: точка + пробел + заглавная буква (но не инициал вида "И.")
    cleaned = cleaned.replace(/\.(\s+)([А-ЯA-Z][а-яa-z]{2,})/g, ',$1$2');

    const parts = cleaned
      .split(/[;,&]/)
      .map(a => a.trim())
      .filter(a => a.length > 1);

    return parts.filter(a => !this.isTranslatorCredit(a) && !this.isJunkAuthor(a));
  }

  private isTranslatorCredit(s: string): boolean {
    return /^(?:перевод|пер\.|translated\s+by|translation\s+by|ed\.|edited\s+by|et\s+al\.?|и\s+др\.?)/i.test(s.trim());
  }

  // ─── Language detection ──────────────────────────────────────────────────────

  /**
   * Определить язык по тексту первой страницы.
   * Используется только когда info.Language отсутствует.
   * Эвристика по характерным символам: кириллица (ru/uk), украинские уникальные (uk),
   * западноевропейские (de/fr/...).
   */
  private detectLanguageFromText(text: string): string | undefined {
    if (!text) return undefined;
    const sample = text.slice(0, 500);

    const cyrillicCount = (sample.match(/[а-яёА-ЯЁ]/g) || []).length;
    const latinCount = (sample.match(/[a-zA-Z]/g) || []).length;

    if (cyrillicCount > 20) {
      // Украинский: уникальные буквы ї, є, і (в русском не используются как таковые)
      const ukrainianUnique = (sample.match(/[їєҐґ]/g) || []).length;
      if (ukrainianUnique > 3) return 'uk';
      return cyrillicCount > latinCount ? 'ru' : undefined;
    }

    if (latinCount > 20 && latinCount > cyrillicCount * 2) {
      // Немецкий: умлауты ä ö ü ß
      const germanChars = (sample.match(/[äöüÄÖÜß]/g) || []).length;
      if (germanChars > 3) return 'de';
      return 'en';
    }

    return undefined;
  }
}
