import { BaseMetadataExtractor, BookMetadata, ExtractOptions } from './BaseExtractor';
import { extractTags, FB2_GENRE_MAP } from '@/utils/genres';
import { DOMParser as XmlDomParser } from '@xmldom/xmldom';
import { runtimeChildPath, runtimeFileExists } from '@/libs/runtimeFileAccess';
import { extractVerifiedIsbn } from './isbn';

/**
 * FB2 cover probing is intentionally tolerant: most imported files do not
 * contain an embedded cover. Keep its diagnostics opt-in, otherwise a large
 * import spends substantial time writing thousands of normal-case log lines.
 */
function debugFb2(message: string): void {
  if (process.env.BOOKLIB_DEBUG_FB2 === '1') {
    console.debug(message);
  }
}

/**
 * Экстрактор метаданных для формата FB2 (FictionBook 2.0)
 * FB2 — это XML-файл с определённой структурой
 */
export class Fb2Extractor extends BaseMetadataExtractor {
  // Кодировки для попыток чтения
  private readonly encodings = ['utf-8', 'windows-1251', 'iso-8859-1'];

  async extract(file: File, options?: ExtractOptions): Promise<BookMetadata> {
    try {
      // FB2 может быть в zip (fbz)
      let xmlContent: string;
      // Для файлов с извлечением обложки читаем полностью (binary-теги в конце файла)
      // Для остальных — частичное чтение для ускорения
      const needsCover = typeof options?.coversPath === 'string' && options.coversPath.length > 0;
      const FULL_READ_THRESHOLD = 50 * 1024 * 1024; // 50MB
      const sizeKB = (file.size / 1024).toFixed(0);

      debugFb2(`[FB2] file=${file.name}, size=${sizeKB}KB, needsCover=${needsCover}, coversPath="${options?.coversPath || '—'}"`);

      if (file.name.endsWith('.fbz') || file.name.endsWith('.zip')) {
        debugFb2('[FB2] extracting from zip (full read)');
        xmlContent = await this.extractFromZip(file);
      } else if (!needsCover && file.size > 256 * 1024) {
        // Без обложки — частичное чтение
        debugFb2('[FB2] readAsTextPartial: без обложки, до </description>');
        xmlContent = await this.readAsTextPartial(file);
      } else if (file.size > FULL_READ_THRESHOLD) {
        // Очень большой файл — частичное чтение, обложку не извлекаем
        debugFb2(`[FB2] readAsTextPartial: файл слишком большой (${sizeKB}KB > 50MB)`);
        xmlContent = await this.readAsTextPartial(file);
      } else {
        // Полное чтение (включая binary-теги с обложкой)
        debugFb2(`[FB2] readAsText: полное чтение файла (${sizeKB}KB)`);
        xmlContent = await this.readAsText(file);
      }

      // Парсинг XML (DOMParser доступен в браузере, XmlDomParser — на сервере)
      const Parser: typeof DOMParser = typeof DOMParser !== 'undefined' ? DOMParser : (XmlDomParser as unknown as typeof DOMParser);
      const parser = new Parser();
      const xmlDoc = parser.parseFromString(xmlContent, 'application/xml');

      // Проверка на ошибки парсинга
      const parserError = xmlDoc.getElementsByTagName('parsererror')[0];
      if (parserError) {
        throw new Error('Failed to parse FB2 XML');
      }

      // Найти блок description
      const description = xmlDoc.getElementsByTagName('description')[0];
      if (!description) {
        throw new Error('No description block in FB2');
      }

      // Извлечь title-info (о произведении)
      const titleInfo = description.getElementsByTagName('title-info')[0];
      
      if (!titleInfo) {
        throw new Error('No title-info in FB2');
      }

      // Извлечение метаданных
      const metadata = this.extractMetadata(titleInfo);
      const publication = this.extractPublicationInfo(description);

      // Извлечь обложку
      const coverResult = await this.extractCoverWithSave(
        xmlDoc, xmlContent, file.name, options
      );
      const coverImage = coverResult.blob;
      const coverFileName = coverResult.coverFileName;
      const coverSavedPath = coverResult.coverSavedPath;

      // Извлечь аннотацию
      const annotation = this.extractAnnotation(titleInfo);

      // Конвертировать жанры FB2 в человекочитаемые
      const normalizedGenres = this.normalizeFb2Genres(metadata.genres);
      const tags = extractTags(metadata.genres.map(g => FB2_GENRE_MAP[g] || g), normalizedGenres);

      return {
        title: metadata.title || file.name.replace(/\.[^/.]+$/, ''),
        authors: metadata.authors,
        genres: normalizedGenres,
        description: annotation || this.stripTags(metadata.description),
        date: this.parseDate(metadata.date || publication.year),
        isbn: publication.isbn,
        language: metadata.language || '',
        publisher: publication.publisher || metadata.publisher,
        series: metadata.series,
        seriesIndex: metadata.seriesIndex,
        tags,
        coverImage,
        coverFileName,
        coverSavedPath,
        subjects: metadata.genres,
        fileSize: file.size,
      };
    } catch (error) {
      console.error('FB2 extraction error:', error);
      throw error;
    }
  }

  /**
   * Определить кодировку по первым байтам XML-файла.
   * XML-декларация всегда ASCII-совместима, поэтому читаем как latin1.
   */
  private detectFb2Encoding(sampleBuf: ArrayBuffer): string {
    const header = new TextDecoder('latin1').decode(new Uint8Array(sampleBuf, 0, Math.min(200, sampleBuf.byteLength)));
    const match = header.match(/encoding=["']([^"']+)["']/i);
    return match ? match[1].toLowerCase() : 'utf-8';
  }

  /**
   * Прочитать файл как текст с авто-определением кодировки.
   * Сначала читаем XML-декларацию (она всегда ASCII), извлекаем encoding="...",
   * затем декодируем весь файл с правильной кодировкой.
   */
  private async readAsText(file: File): Promise<string> {
    const arrayBuffer = await file.arrayBuffer();
    const declaredEncoding = this.detectFb2Encoding(arrayBuffer);

    // Если кодировка явно объявлена — используем её
    try {
      return new TextDecoder(declaredEncoding).decode(arrayBuffer);
    } catch {
      // TextDecoder не знает такую кодировку — попробуем перебором
    }

    // Fallback: перебираем кодировки
    for (const encoding of this.encodings) {
      try {
        const text = new TextDecoder(encoding).decode(arrayBuffer);
        if (text.includes('<?xml') || text.includes('<FictionBook')) {
          return text;
        }
      } catch {
        continue;
      }
    }

    throw new Error('Failed to decode FB2 file');
  }

  /**
   * Частичное чтение: читаем чанками по 64KB до закрытия тега </description>.
   * Возвращает урезанный XML, пригодный для парсинга метаданных.
   * Бинарные блоки (<binary>) находятся после </description> и не включаются —
   * обложка будет извлечена лениво через extractCoverOnly().
   */
  private async readAsTextPartial(file: File): Promise<string> {
    const CHUNK = 64 * 1024;
    const MARKER = '</description>';

    // Detect encoding from first chunk
    const firstChunkBuf = await file.slice(0, Math.min(CHUNK, file.size)).arrayBuffer();
    const encoding = this.detectFb2Encoding(firstChunkBuf);
    let decoder: TextDecoder;
    try { decoder = new TextDecoder(encoding); }
    catch { decoder = new TextDecoder('utf-8'); }

    let content = '';
    let offset = 0;

    while (offset < file.size) {
      const end = Math.min(offset + CHUNK, file.size);
      const chunkBuf = offset === 0 ? firstChunkBuf : await file.slice(offset, end).arrayBuffer();
      content += decoder.decode(new Uint8Array(chunkBuf), { stream: end < file.size });
      offset = end;

      const markerIdx = content.indexOf(MARKER);
      if (markerIdx !== -1) {
        // Close document so the parser gets valid XML
        content = content.substring(0, markerIdx + MARKER.length) + '\n</FictionBook>';
        break;
      }
    }

    return content;
  }

  /**
   * Извлечь только обложку из FB2-файла (полное чтение).
   * Вызывается лениво из getCover() когда файл уже был проимпортирован
   * с частичным чтением (без обложки).
   */
  async extractCoverOnly(file: File): Promise<Blob | undefined> {
    try {
      let xmlContent: string;
      if (file.name.endsWith('.fbz') || file.name.endsWith('.zip')) {
        xmlContent = await this.extractFromZip(file);
      } else {
        xmlContent = await this.readAsText(file);
      }
      const Parser: typeof DOMParser = typeof DOMParser !== 'undefined'
        ? DOMParser : (XmlDomParser as unknown as typeof DOMParser);
      const xmlDoc = new Parser().parseFromString(xmlContent, 'application/xml');
      return this.extractCover(xmlDoc, xmlContent);
    } catch {
      return undefined;
    }
  }

  /**
   * Извлечь FB2 из ZIP архива
   */
  private async extractFromZip(file: File): Promise<string> {
    const { makeZipLoader } = await import('@/utils/zipLoader');
    const loader = await makeZipLoader(file);
    
    // Найти .fb2 файл в архиве
    const fb2Entry = loader.entries.find(e => e.filename.endsWith('.fb2'));
    if (!fb2Entry) {
      throw new Error('No FB2 file found in archive');
    }

    const content = await loader.loadText(fb2Entry.filename);
    if (!content) {
      throw new Error('Failed to read FB2 from archive');
    }

    return content;
  }

  /**
   * Извлечь базовые метаданные
   */
  private extractPublicationInfo(description: Element): {
    isbn?: string;
    publisher: string;
    year: string;
  } {
    const publication = description.getElementsByTagName('publish-info')[0];
    if (!publication) return { publisher: '', year: '' };
    const get = (tagName: string) => publication.getElementsByTagName(tagName)[0]?.textContent?.trim() || '';
    return {
      isbn: extractVerifiedIsbn([get('isbn')]),
      publisher: get('publisher'),
      year: get('year'),
    };
  }

  private extractMetadata(titleInfo: Element): {
    title: string;
    authors: string[];
    genres: string[];
    description: string;
    date: string;
    language: string;
    publisher: string;
    series: string;
    seriesIndex: number | undefined;
  } {
    // Helper для получения текста из тега
    const getTagText = (parent: Element, tagName: string): string => {
      const tag = parent.getElementsByTagName(tagName)[0];
      return tag?.textContent?.trim() || '';
    };

    // Извлечь авторов
    const authorElements = titleInfo.getElementsByTagName('author');
    const authors: string[] = [];
    for (const author of Array.from(authorElements)) {
      const firstName = getTagText(author, 'first-name');
      const middleName = getTagText(author, 'middle-name');
      const lastName = getTagText(author, 'last-name');
      
      const fullName = [lastName, firstName, middleName].filter(Boolean).join(' ');
      if (fullName) {
        authors.push(fullName);
      }
    }

    // Жанры
    const genreElements = titleInfo.getElementsByTagName('genre');
    const genres = Array.from(genreElements).map(e => e.textContent?.trim() || '').filter(Boolean);

    // Серия
    const sequenceElement = titleInfo.getElementsByTagName('sequence')[0];
    let series = '';
    let seriesIndex: number | undefined;
    
    if (sequenceElement) {
      series = sequenceElement.getAttribute('name') || '';
      const seqNumber = sequenceElement.getAttribute('number');
      seriesIndex = seqNumber ? parseFloat(seqNumber) : undefined;
    }

    // Дата
    const dateElement = titleInfo.getElementsByTagName('date')[0];
    let date = dateElement?.textContent?.trim() || '';
    // Дата может быть в атрибуте value
    if (!date && dateElement?.getAttribute('value')) {
      date = dateElement.getAttribute('value') || '';
    }

    // Язык
    const lang = getTagText(titleInfo, 'lang');

    return {
      title: getTagText(titleInfo, 'book-title'),
      authors,
      genres,
      description: '', // Аннотация извлекается отдельно
      date,
      language: lang,
      publisher: '',
      series,
      seriesIndex,
    };
  }

  /**
   * Извлечь аннотацию
   */
  private extractAnnotation(titleInfo: Element): string {
    const annotation = titleInfo.getElementsByTagName('annotation')[0];
    if (!annotation) return '';

    // Рекурсивно извлечь текст из всех элементов
    const extractText = (element: Element): string => {
      let text = '';
      for (const child of Array.from(element.childNodes)) {
        if (child.nodeType === 3 /* TEXT_NODE */) {
          text += child.textContent;
        } else if (child.nodeType === 1 /* ELEMENT_NODE */) {
          const childElement = child as Element;
          
          // Обработка параграфов
          if (childElement.tagName === 'p') {
            text += '\n\n' + extractText(childElement);
          }
          // Обработка форматирования
          else if (['strong', 'b', 'i', 'em', 'style'].includes(childElement.tagName)) {
            text += extractText(childElement);
          }
          // Пропустить пустые элементы
          else if (['empty-line'].includes(childElement.tagName)) {
            text += '\n\n';
          }
          else {
            text += extractText(childElement);
          }
        }
      }
      return text.trim();
    };

    return extractText(annotation);
  }

  /**
   * Получить href из image-элемента (поддержка разных вариантов namespace)
   */
  private getImageHref(element: Element): string {
    return element.getAttributeNS('http://www.w3.org/1999/xlink', 'href')
      || element.getAttribute('l:href')
      || element.getAttribute('xlink:href')
      || element.getAttribute('href')
      || '';
  }

  /**
   * Извлечь base64-данные binary-элемента напрямую из XML-строки.
   * xmldom может некорректно собирать textContent для больших (до 10МБ) блоков,
   * поэтому работаем с исходной строкой через regex.
   */
  private extractBinaryFromSource(xmlContent: string, imageId: string): Blob | undefined {
    // Ищем <binary id="imageId" content-type="...">...base64...</binary>
    // Экранируем спецсимволы в imageId для regex
    const escapedId = imageId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(
      `<binary[^>]+id=["']${escapedId}["'][^>]*>([\\s\\S]*?)</binary>`,
      'i'
    );
    const match = xmlContent.match(re);
    if (!match) {
      debugFb2(`[FB2 cover] binary id="${imageId}" not found by regex`);
      return undefined;
    }

    // Извлечь content-type из открывающего тега
    const tagMatch = match[0].match(/content-type=["']([^"']+)["']/i);
    const contentType = tagMatch?.[1] || 'image/jpeg';
    const base64Len = match[1].length;

    try {
      // Buffer.from с 'base64' автоматически игнорирует пробелы и переносы строк
      const bytes = Buffer.from(match[1], 'base64');
      if (bytes.length === 0) {
        debugFb2(`[FB2 cover] binary id="${imageId}" decoded to 0 bytes (base64 len=${base64Len})`);
        return undefined;
      }
      if (bytes.length < 1024) {
        debugFb2(`[FB2 cover] binary id="${imageId}" suspiciously small: ${bytes.length} bytes (base64 len=${base64Len}, content-type=${contentType})`);
      } else {
        debugFb2(`[FB2 cover] binary id="${imageId}" OK: ${bytes.length} bytes, content-type=${contentType}`);
      }
      return new Blob([bytes], { type: contentType });
    } catch (err) {
      console.error(`[FB2 cover] binary id="${imageId}" decode error:`, err);
      return undefined;
    }
  }

  /**
   * Извлечь обложку с проверкой и сохранением
   */
  private async extractCoverWithSave(
    xmlDoc: XMLDocument,
    xmlContent: string,
    fileName: string,
    options?: ExtractOptions
  ): Promise<{ blob: Blob | undefined; coverFileName: string | undefined; coverSavedPath: string | undefined }> {
    if (options?.skipCover) {
      debugFb2('[FB2] extractCover: пропущено (skipCover=true)');
      return { blob: undefined, coverFileName: undefined, coverSavedPath: undefined };
    }

    const baseName = fileName.replace(/\.[^/.]+$/, '');

    // Проверить существует ли обложка в coversPath
    const coverFile = options?.coversPath
      ? this._resolveCoverFile(baseName, options.coversPath)
      : null;

    if (coverFile) {
      debugFb2(`[FB2] extractCover: пропущено — файл уже есть (${coverFile})`);
      return { blob: undefined, coverFileName: baseName + '.jpg', coverSavedPath: coverFile };
    }

    // Извлечь обложку из FB2
    const coverBlob = await this.extractCover(xmlDoc, xmlContent);
    if (!coverBlob) {
      debugFb2('[FB2] extractCover: не извлечена (нет cover-image в FB2)');
      return { blob: undefined, coverFileName: undefined, coverSavedPath: undefined };
    }

    // Сохранить сразу на диск
    const coverFileName = baseName + '.jpg';
    const savedPath = await this._saveCoverToDisk(coverBlob, coverFileName, options?.coversPath);
    if (savedPath) {
      debugFb2(`[FB2] extractCover: сохранено → ${savedPath} (${(coverBlob.size / 1024).toFixed(0)}KB)`);
    }

    return { blob: coverBlob, coverFileName, coverSavedPath: savedPath || undefined };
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
  private async _saveCoverToDisk(blob: Blob, coverFileName: string, coversPath?: string): Promise<string | undefined> {
    if (!coversPath) return undefined;

    const { writeFileSync, mkdirSync, existsSync } = require('fs');

    try {
      if (!existsSync(coversPath)) mkdirSync(coversPath, { recursive: true });
      const filePath = runtimeChildPath(coversPath, coverFileName);
      const arrayBuffer = await blob.arrayBuffer();
      const buffer = Buffer.from(new Uint8Array(arrayBuffer));
      writeFileSync(filePath, buffer);
      return filePath;
    } catch (err) {
      debugFb2(`[FB2] _saveCoverToDisk: ошибка — ${err}`);
      return undefined;
    }
  }

  /**
   * Извлечь обложку.
   * Использует xmlDoc для навигации по структуре, но бинарные данные
   * извлекает напрямую из исходной XML-строки для надёжности с большими блоками.
   */
  private async extractCover(xmlDoc: XMLDocument, xmlContent: string): Promise<Blob | undefined> {
    // Диагностика: проверить что реально есть в XML
    const hasCoverpageRaw = xmlContent.includes('<coverpage');
    const binaryTagMatches = xmlContent.match(/<binary\b[^>]*>/gi);
    debugFb2(`[FB2 cover] raw XML check: <coverpage in string=${hasCoverpageRaw}, <binary> tags found=${binaryTagMatches?.length ?? 0}`);
    if (binaryTagMatches && binaryTagMatches.length > 0) {
      // Показать первые 3 открывающих тега binary для диагностики
      for (const tag of binaryTagMatches.slice(0, 3)) {
        debugFb2(`[FB2 cover]   binary tag: ${tag.substring(0, 200)}`);
      }
    }

    // 1. Попытка через coverpage → image (xmldom)
    const coverPage = xmlDoc.getElementsByTagName('coverpage')[0];
    if (coverPage) {
      const imageElement = coverPage.getElementsByTagName('image')[0];
      if (imageElement) {
        const href = this.getImageHref(imageElement);
        const imageId = href.startsWith('#') ? href.substring(1) : href;
        debugFb2(`[FB2 cover] coverpage href="${href}" → imageId="${imageId}"`);

        if (imageId) {
          const blob = this.extractBinaryFromSource(xmlContent, imageId);
          if (blob) return blob;
        }
      } else {
        debugFb2('[FB2 cover] coverpage found but no <image> inside');
      }
    } else {
      debugFb2(`[FB2 cover] xmldom getElementsByTagName("coverpage") returned nothing (raw string has it: ${hasCoverpageRaw})`);
    }

    // 2. Fallback: regex по coverpage в исходной строке (на случай если xmldom не нашёл)
    if (hasCoverpageRaw) {
      const cpMatch = xmlContent.match(/<coverpage[^>]*>([\s\S]*?)<\/coverpage>/i);
      if (cpMatch) {
        const imgMatch = cpMatch[1].match(/(?:l:|xlink:)?href=["']#?([^"']+)["']/i);
        if (imgMatch) {
          debugFb2(`[FB2 cover] regex coverpage found imageId="${imgMatch[1]}"`);
          const blob = this.extractBinaryFromSource(xmlContent, imgMatch[1]);
          if (blob) return blob;
        }
      }
    }

    // 3. Fallback: первый binary с content-type image/*
    debugFb2('[FB2 cover] trying fallback: first binary with image/* content-type');
    if (binaryTagMatches) {
      for (const tag of binaryTagMatches) {
        const idMatch = tag.match(/\bid=["']([^"']+)["']/i);
        const ctMatch = tag.match(/content-type=["']([^"']+)["']/i);
        if (!idMatch) continue;
        const id = idMatch[1];
        const ct = ctMatch?.[1] || '';
        if (ct.startsWith('image/')) {
          debugFb2(`[FB2 cover] fallback candidate: id="${id}" content-type="${ct}"`);
          const blob = this.extractBinaryFromSource(xmlContent, id);
          if (blob) return blob;
        }
      }
    }

    debugFb2('[FB2 cover] no cover found at all');
    return undefined;
  }

  /**
   * Конвертировать жанры FB2 в человекочитаемые названия
   */
  private normalizeFb2Genres(fb2Genres: string[]): string[] {
    return fb2Genres.map(genre => {
      // Маппинг из кода FB2 в название
      const mapped = FB2_GENRE_MAP[genre];
      if (mapped) return mapped;
      
      // Если нет маппинга, конвертировать код в название
      // sf_space -> Космическая фантастика
      return genre.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
    });
  }
}
