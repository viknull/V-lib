import type { SourceConfig, FilesystemSourceConfig } from '@/types/library';
import type { BookImporter, ImportedBook, ValidationResult, ScanOptions } from './types';
import { readdirSync, statSync, readFileSync, writeFileSync, mkdirSync, existsSync, type Stats } from 'fs';
import { join, extname, basename, relative, parse as parsePath } from 'path';
import { getDataDir } from '@/utils/fileUtils';
import { createHash } from 'crypto';
import { parseFilename, stripExtension } from '@/services/extractors/filenameParser';
import { resolveTitle } from '@/services/extractors/titleResolver';
import { cleanBookAuthors, cleanBookDescription, cleanBookTitle } from './metadataNormalize';

const BOOK_EXTENSIONS = new Set([
  'epub', 'fb2', 'fbz', 'pdf', 'mobi', 'azw', 'azw3', 'cbz',
  'txt', 'md', 'djvu', 'doc', 'docx', 'rtf', 'htm', 'html',
]);

/**
 * Extract publication year from filename.
 * Handles common patterns: "-- 2019", "(2023)", "_2020_", "Author 2019.pdf"
 */
function extractYearFromFilename(fileName: string): number | undefined {
  const patterns = [
    /--\s*((?:19|20)\d{2})\b/,          // "-- 2019"
    /\[((?:19|20)\d{2})\]/,              // "[2019]"
    /\(((?:19|20)\d{2})\)/,              // "(2019)"
    /[_\s]((?:19|20)\d{2})[_.\s]/,      // "_2019_" or " 2019."
    /\b((?:19|20)\d{2})(?:\.\w+)?$/,    // "title 2019.pdf" at end
  ];
  for (const p of patterns) {
    const m = fileName.match(p);
    if (m) {
      const y = parseInt(m[1]);
      if (y >= 1900 && y <= 2030) return y;
    }
  }
  return undefined;
}

/**
 * Извлечь серию/коллекцию из пути к файлу.
 * Ищет родительские директории с признаками серии (ключевые слова, годы в скобках).
 */
function extractSeriesFromPath(filePath: string): string | undefined {
  if (!filePath) return undefined;
  const parts = filePath.replace(/\\/g, '/').split('/').filter(p => p.length > 0);
  if (parts.length < 3) return undefined;

  const dirs = parts.slice(Math.max(0, parts.length - 5), parts.length - 1);

  const seriesParts: string[] = [];
  for (const dir of dirs) {
    if (dir.length < 3) continue;
    if (/^[a-zA-Z]:?$/.test(dir)) continue;
    if (/^(books?|lib|library|downloads?|documents?|data|files?|uploads?|tmp|temp|src|dist|public|static|home|users?|var|opt|mnt|media|volumes?)$/i.test(dir)) continue;

    const isSeriesLike =
      /серия|series|сборник|коллекция|collection|подбор|собрание|журнал|journal/i.test(dir) ||
      /\[\d{4}/.test(dir) ||
      /\(\d{4}/.test(dir) ||
      /\[\d+\s+(книг|book)/i.test(dir);

    const isAuthorFolder = /^[А-ЯA-Z][а-яa-z]+\s+[А-ЯA-Z]\.?(\s|$)/.test(dir) && dir.length < 40;

    if (isSeriesLike || (seriesParts.length > 0 && isAuthorFolder)) {
      seriesParts.push(dir);
    }
  }

  return seriesParts.length > 0 ? seriesParts.join('; ') : undefined;
}

/**
 * Разделить строку авторов из имени файла на массив.
 * "Болотов А.А., Гашков С.Б." → ["Болотов А.А.", "Гашков С.Б."]
 * "Кондратьев, Кучма" → ["Кондратьев", "Кучма"]
 */
function splitFilenameAuthors(raw: string): string[] {
  if (!raw) return [];
  // Разделяем по запятой, но не внутри инициалов (А.А.,<space> — разделитель, А.,Б. — нет)
  return raw
    .split(/,\s+/)
    .map(a => a.trim())
    .filter(a => a.length > 0);
}

/**
 * Объединить серию из метаданных экстрактора и из пути к файлу.
 * Приоритет: extractorSeries. pathSeries добавляется только если не является
 * подстрокой extractorSeries (и наоборот). Дубли через "; " не создаём.
 */
function mergeSeries(extractorSeries: string | undefined, pathSeries: string | undefined): string | undefined {
  if (!extractorSeries && !pathSeries) return undefined;
  if (!pathSeries) return extractorSeries;
  if (!extractorSeries) return pathSeries;
  if (extractorSeries === pathSeries) return extractorSeries;

  // Нормализуем для сравнения (нижний регистр, без лишних пробелов)
  const normExt = extractorSeries.toLowerCase().trim();
  const normPath = pathSeries.toLowerCase().trim();

  // Если одна серия содержится в другой — берём более длинную
  if (normExt.includes(normPath) || normPath.includes(normExt)) {
    return extractorSeries.length >= pathSeries.length ? extractorSeries : pathSeries;
  }

  // Обе серии дают разную информацию — объединяем, но pathSeries первой (топологический контекст)
  // Ограничение: если pathSeries слишком длинная (>100 символов, вероятно набор папок) — не добавляем
  if (pathSeries.length > 100) return extractorSeries;

  return `${pathSeries}; ${extractorSeries}`;
}

interface FileEntry { path: string; stat: Stats }

/** Recursively collect book files with their already-fetched stat */
function collectFiles(dir: string, recursive: boolean, maxDepth = 10, depth = 0): FileEntry[] {
  if (depth > maxDepth) return [];
  const files: FileEntry[] = [];

  let items: string[];
  try { items = readdirSync(dir); } catch { return []; }

  for (const item of items) {
    const fullPath = join(dir, item);
    try {
      const stat = statSync(fullPath);
      if (stat.isDirectory() && recursive) {
        files.push(...collectFiles(fullPath, recursive, maxDepth, depth + 1));
      } else if (stat.isFile()) {
        const ext = extname(item).slice(1).toLowerCase();
        if (BOOK_EXTENSIONS.has(ext)) {
          files.push({ path: fullPath, stat });
        }
      }
    } catch { /* skip inaccessible */ }
  }

  return files;
}

/** Concurrency limiter — avoids importing p-limit */
class Semaphore {
  private queue: (() => void)[] = [];
  constructor(private slots: number) {}
  acquire(): Promise<void> {
    if (this.slots > 0) { this.slots--; return Promise.resolve(); }
    return new Promise(resolve => this.queue.push(resolve));
  }
  release() {
    const next = this.queue.shift();
    if (next) next(); else this.slots++;
  }
}

/**
 * Resolve virtual fs:// path to real filesystem path.
 */
function resolveRealPath(rootPath: string, filePath: string): string {
  const match = filePath.match(/^fs:\/\/\d+\/(.+)$/);
  if (match) return join(rootPath, match[1]);
  return filePath; // backward compat: real path stored directly
}

/**
 * Extract cover image from the first page of a PDF by finding the largest
 * embedded image XObject via pdfjs operator list, then converting to JPEG
 * with sharp. Returns null if the page has no embedded raster images (vector/text covers).
 */
async function extractPdfCoverImage(filePath: string): Promise<Buffer | null> {
  try {
    const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs' as any);

    if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
      // resolve('pdfjs-dist') → path/to/node_modules/pdfjs-dist/index.js
      // Не используем req.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs') —
      // это ESM-файл, который require() не может загрузить.
      const { createRequire } = await import('module');
      const { dirname, join } = await import('path');
      const req = createRequire(import.meta.url);
      const pkgPath = req.resolve('pdfjs-dist/package.json');
      const pkgDir = dirname(pkgPath);
      pdfjsLib.GlobalWorkerOptions.workerSrc = join(pkgDir, 'legacy', 'build', 'pdf.worker.mjs');
    }

    const data = readFileSync(filePath);
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(data),
      useWorkerFetch: false,
      isEvalSupported: false,
      disableFontFace: true,
      stopAtErrors: false,
    });
    loadingTask.promise.catch(() => {});
    const pdf = await loadingTask.promise;
    const page = await pdf.getPage(1);

    // Populate page.objs with image data
    const ops = await page.getOperatorList();

    // Collect unique image XObject keys from page 1
    const imageKeys: string[] = [];
    for (let i = 0; i < ops.fnArray.length; i++) {
      if (ops.fnArray[i] === pdfjsLib.OPS.paintImageXObject) {
        const key = ops.argsArray[i][0] as string;
        if (!imageKeys.includes(key)) imageKeys.push(key);
      }
    }

    if (imageKeys.length === 0) return null;

    // Find the largest image (most likely the full-page cover)
    let bestImg: { data: Uint8ClampedArray; width: number; height: number; kind: number } | null = null;
    for (const key of imageKeys) {
      const imgData = await new Promise<any>((resolve) => {
        // page.objs.get(key, cb) calls cb immediately if already resolved
        // (which it is after getOperatorList() completes)
        const timer = setTimeout(() => resolve(null), 3000);
        page.objs.get(key, (d: any) => {
          clearTimeout(timer);
          resolve(d ?? null);
        });
      });

      if (imgData?.data && imgData.width > 0 && imgData.height > 0) {
        if (!bestImg || imgData.width * imgData.height > bestImg.width * bestImg.height) {
          bestImg = imgData;
        }
      }
    }

    if (!bestImg) return null;

    // ImageKind: 1=GRAYSCALE_1BPP (packed bits), 2=RGB_24BPP, 3=RGBA_32BPP
    // Skip 1bpp — covers are never monochrome bitmaps in practice
    if (bestImg.kind === 1) return null;
    const channels = bestImg.kind === 2 ? 3 : 4;

    const sharpModule = await import('sharp');
    const sharp = sharpModule.default ?? sharpModule;
    return await sharp(Buffer.from(bestImg.data.buffer ?? bestImg.data), {
      raw: { width: bestImg.width, height: bestImg.height, channels },
    })
      .jpeg({ quality: 85 })
      .toBuffer();
  } catch {
    return null;
  }
}

export class FilesystemImporter implements BookImporter {
  readonly type = 'filesystem';

  async validate(config: SourceConfig): Promise<ValidationResult> {
    const c = config as FilesystemSourceConfig;
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!c.root_path) {
      errors.push('root_path is required');
      return { valid: false, errors, warnings };
    }

    if (!existsSync(c.root_path)) {
      errors.push(`root_path not found: ${c.root_path}`);
      return { valid: false, errors, warnings };
    }

    // Quick scan for stats
    const files = collectFiles(c.root_path, c.recursive !== false);
    if (files.length === 0) {
      warnings.push('No book files found in the specified directory');
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      stats: { totalFiles: files.length },
    };
  }

  async *scan(sourceId: number, config: SourceConfig, options?: ScanOptions): AsyncGenerator<ImportedBook> {
    const c = config as FilesystemSourceConfig;
    const rootPath = c.root_path;
    const allFiles = collectFiles(rootPath, c.recursive !== false);

    // Hoist module imports outside the loop
    const { extractMetadata } = await import('@/services/extractors');
    const { mapGenres, getGenreGroup } = await import('@/services/inpx/genreMap');

    // Apply format filter and limit up-front
    const filtered = allFiles.filter(({ path }) => {
      const fmt = extname(path).slice(1).toUpperCase();
      return !options?.formats || options.formats.includes(fmt);
    });
    const limited = options?.limit ? filtered.slice(0, options.limit) : filtered;
    const total = limited.length;

    const sem = new Semaphore(4); // 4 files in parallel

    const processFile = async ({ path: absFilePath, stat }: FileEntry): Promise<ImportedBook | null> => {
      await sem.acquire();
      try {
        const ext = extname(absFilePath).slice(1).toLowerCase();

        // Single read: buffer reused for MD5 and extractor
        const fileBuffer = readFileSync(absFilePath);
        const md5 = createHash('md5').update(fileBuffer).digest('hex');

        // Проверить существует ли уже обложка в covers_path перед извлечением
        const baseName = basename(absFilePath, extname(absFilePath));
        let existingCoverPath: string | undefined;
        if (c.covers_path) {
          for (const coverExt of ['jpg', 'jpeg', 'png', 'webp']) {
            const candidate = join(c.covers_path, `${baseName}.${coverExt}`);
            if (existsSync(candidate)) {
              existingCoverPath = candidate;
              break;
            }
          }
        }

        let metadata: Partial<ImportedBook> & { coverSavedPath?: string } = {};
        try {
          const blob = new Blob([fileBuffer]);
          const file = new File([blob], basename(absFilePath), { type: getMimeType(ext) });
          const extracted = await extractMetadata(file, {
            filePath: absFilePath,
            coversPath: c.covers_path,
            buffer: fileBuffer,
            profile: 'import-fast',
            skipCover: !!existingCoverPath,
          });
          if (extracted) {
            const subjects = extracted.subjects || [];
            const extractedYear = extracted.date
              ? parseInt(extracted.date.substring(0, 4)) || undefined
              : undefined;
            metadata = {
              title: extracted.title || undefined,
              authors: extracted.authors || [],
              year: extractedYear,
              language: extracted.language || undefined,
              description: extracted.description || undefined,
              genres: subjects.length > 0 ? mapGenres(subjects) : [],
              genreGroups: subjects.map(g => getGenreGroup(g)).filter(Boolean) as string[],
              publisher: extracted.publisher || undefined,
              pages: extracted.pageCount || undefined,
              series: extracted.series || undefined,
              coverSavedPath: extracted.coverSavedPath,
            };
          }
        } catch { /* metadata extraction failed, use filename */ }

        // Парсим имя файла для всех форматов — получаем title, author, year
        const filenameStem = stripExtension(basename(absFilePath));
        const filenameInfo = parseFilename(filenameStem);
        const filenameFallback = filenameStem.replace(/[_\-\.]+/g, ' ').replace(/\s+/g, ' ').trim();
        const resolvedTitle = resolveTitle([
          { source: 'extractor', value: metadata.title },
          { source: 'filename', value: filenameStem },
        ], {
          filePath: absFilePath,
          fallbackTitle: filenameFallback,
        });

        let authors: string[];
        if (metadata.authors && metadata.authors.length > 0) {
          authors = cleanBookAuthors(metadata.authors);
        } else if (resolvedTitle.derivedAuthor) {
          authors = cleanBookAuthors(splitFilenameAuthors(resolvedTitle.derivedAuthor));
        } else if (filenameInfo.author) {
          authors = cleanBookAuthors(splitFilenameAuthors(filenameInfo.author));
        } else {
          authors = [];
        }

        const title = cleanBookTitle(resolvedTitle.title) ||
          cleanBookTitle(filenameInfo.title) ||
          cleanBookTitle(filenameFallback) ||
          resolvedTitle.title;
        const description = cleanBookDescription(metadata.description, title, authors);

        const relPath = relative(rootPath, absFilePath).replace(/\\/g, '/');
        const resolvedCoverPath = metadata.coverSavedPath || existingCoverPath;
        const coverFilename = resolvedCoverPath
          ? parsePath(resolvedCoverPath).base
          : undefined;

        const year = metadata.year || resolvedTitle.derivedYear || filenameInfo.year || extractYearFromFilename(basename(absFilePath));

        // Серия: предпочитаем метаданные экстрактора; из пути добавляем только если нет дубля
        const extractorSeries = metadata.series;
        const pathSeries = extractSeriesFromPath(absFilePath);
        const series = mergeSeries(extractorSeries, pathSeries);

        // Относительные папки для создания категорий (без имени файла)
        const folderPath = relPath.includes('/') ? relPath.substring(0, relPath.lastIndexOf('/')) : undefined;

        const book: ImportedBook = {
          title,
          authors,
          year,
          description,
          language: metadata.language,
          publisher: metadata.publisher,
          pages: metadata.pages,
          series,
          genres: metadata.genres,
          genreGroups: metadata.genreGroups,
          format: ext,
          filePath: `fs://${sourceId}/${relPath}`,
          fileSize: stat.size,
          md5,
          coverPath: coverFilename,
          sourceMetadata: {
            originalFilename: basename(absFilePath),
            fileMtime: Math.floor(stat.mtimeMs / 1000),
            coverFilename,
            folderPath,
          },
        };

        // Language filter
        if (options?.languages && book.language && !options.languages.includes(book.language)) return null;

        return book;
      } catch {
        return null; // skip problematic files
      } finally {
        sem.release();
      }
    };

    // Process in batches of 16 (4 concurrent), yield in original order
    const BATCH = 16;
    let processed = 0;

    for (let i = 0; i < limited.length; i += BATCH) {
      const batch = limited.slice(i, i + BATCH);
      const results = await Promise.all(batch.map(processFile));

      for (const book of results) {
        if (!book) continue;
        processed++;
        options?.onProgress?.(processed, total);
        yield book;
      }
    }
  }

  async getFileContent(config: SourceConfig, filePath: string): Promise<Buffer> {
    const c = config as FilesystemSourceConfig;
    return readFileSync(resolveRealPath(c.root_path, filePath));
  }

  async getCover(config: SourceConfig, book: ImportedBook): Promise<Buffer | null> {
    if (book.coverData) return book.coverData;

    const c = config as FilesystemSourceConfig;
    const name = basename(book.filePath, extname(book.filePath));
    const format = extname(book.filePath).slice(1).toLowerCase();

    // Check covers directory for pre-existing cover file
    if (c.covers_path) {
      for (const ext of ['jpg', 'jpeg', 'png', 'webp']) {
        const coverPath = join(c.covers_path, `${name}.${ext}`);
        if (existsSync(coverPath)) {
          return readFileSync(coverPath);
        }
      }
    }

    // Check main data/covers cache (saved by a previous extraction)
    if (book.md5) {
      const cachedPath = join(getDataDir(), 'covers', `${book.md5}.jpg`);
      if (existsSync(cachedPath)) {
        return readFileSync(cachedPath);
      }
    }

    // FB2/FBZ: extract cover from binary section (full read, deferred)
    if (format === 'fb2' || format === 'fbz') {
      const realPath = resolveRealPath(c.root_path, book.filePath);
      if (!existsSync(realPath)) return null;

      try {
        const { Fb2Extractor } = await import('@/services/extractors/Fb2Extractor');
        const fileBuffer = readFileSync(realPath);
        const blob = new Blob([fileBuffer]);
        const file = new File([blob], basename(realPath), { type: 'application/fb2' });
        const coverBlob = await new Fb2Extractor().extractCoverOnly(file);
        if (!coverBlob) return null;

        const coverBuf = Buffer.from(await coverBlob.arrayBuffer());
        if (c.covers_path) {
          try {
            if (!existsSync(c.covers_path)) mkdirSync(c.covers_path, { recursive: true });
            writeFileSync(join(c.covers_path, `${name}.jpg`), coverBuf);
          } catch { /* ignore save error */ }
        } else if (book.md5) {
          try {
            const coversDir = join(getDataDir(), 'covers');
            if (!existsSync(coversDir)) mkdirSync(coversDir, { recursive: true });
            writeFileSync(join(coversDir, `${book.md5}.jpg`), coverBuf);
          } catch { /* ignore save error */ }
        }
        return coverBuf;
      } catch {
        return null;
      }
    }

    // PDF: render first page and extract the largest embedded raster image
    if (format === 'pdf') {
      const realPath = resolveRealPath(c.root_path, book.filePath);
      if (!existsSync(realPath)) return null;

      const coverBuf = await extractPdfCoverImage(realPath);
      if (!coverBuf) return null;

      // Save to covers_path (if configured) or to data/covers/{md5}.jpg
      if (c.covers_path) {
        try {
          if (!existsSync(c.covers_path)) mkdirSync(c.covers_path, { recursive: true });
          writeFileSync(join(c.covers_path, `${name}.jpg`), coverBuf);
        } catch { /* ignore save error */ }
      } else if (book.md5) {
        try {
          const coversDir = join(getDataDir(), 'covers');
          if (!existsSync(coversDir)) mkdirSync(coversDir, { recursive: true });
          writeFileSync(join(coversDir, `${book.md5}.jpg`), coverBuf);
        } catch { /* ignore save error */ }
      }

      return coverBuf;
    }

    return null;
  }

}

function getMimeType(ext: string): string {
  const map: Record<string, string> = {
    epub: 'application/epub+zip',
    fb2: 'application/fb2',
    fbz: 'application/fb2',
    pdf: 'application/pdf',
    mobi: 'application/x-mobipocket-ebook',
    txt: 'text/plain',
    html: 'text/html',
    htm: 'text/html',
  };
  return map[ext] || 'application/octet-stream';
}
