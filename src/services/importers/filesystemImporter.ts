import type { SourceConfig, FilesystemSourceConfig } from '@/types/library';
import type {
  BookImporter,
  ImportedBook,
  ValidationResult,
  ScanOptions,
  FileContentStream,
  ImportScanPlan,
} from './types';
import { openLocalFileStream, resolvePathInRoot } from './fileStreaming';
import { createReadStream, statSync, readFileSync, writeFileSync, mkdirSync, existsSync, type Stats } from 'fs';
import { opendir, readFile } from 'fs/promises';
import { join, extname, basename, relative, parse as parsePath } from 'path';
import { availableParallelism } from 'os';
import { getDataDir } from '@/utils/fileUtils';
import { createHash } from 'crypto';
import { parseFilename, stripExtension } from '@/services/extractors/filenameParser';
import { resolveTitle } from '@/services/extractors/titleResolver';
import { cleanBookAuthors, cleanBookDescription, cleanBookTitle } from './metadataNormalize';
import { makeFilesystemWorkKey } from '../import/filesystemWorkKey';
import { makePhysicalFileIdentity } from '../import/physicalFileIdentity';
import { classifyFilesystemCandidate } from './filesystemFileClassifier';
import { FilesystemMetadataWorkerPool } from './filesystemMetadataWorkerPool';
import type {
  FilesystemExtractedMetadata,
  FilesystemMetadataResult,
} from './filesystemMetadataWorkerTypes';
import { runtimeChildPath, runtimeFileExists, runtimeReadFileSync } from '@/libs/runtimeFileAccess';

const BOOK_EXTENSIONS = new Set([
  'epub', 'fb2', 'fbz', 'pdf', 'mobi', 'azw', 'azw3', 'cbz',
  'txt', 'md', 'djvu', 'doc', 'docx', 'rtf', 'htm', 'html',
]);
const METADATA_EXTENSIONS = new Set(['epub', 'fb2', 'fbz', 'pdf', 'djvu', 'txt', 'md']);
const MAX_METADATA_FILE_SIZE = 64 * 1024 * 1024;

function metadataWorkerCount(): number {
  const configured = Number(process.env.FILESYSTEM_METADATA_WORKERS);
  if (Number.isSafeInteger(configured) && configured > 0) return Math.min(8, configured);
  return Math.min(4, Math.max(1, availableParallelism() - 1));
}

async function hashFile(filePath: string): Promise<string> {
  const hash = createHash('md5');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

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
 * Prefer valid structured authors, but never let a non-empty garbage extractor
 * field suppress a trustworthy author parsed from the filename.
 */
export function resolveFilesystemAuthors(
  extractedAuthors: Array<string | null | undefined> | null | undefined,
  derivedAuthor?: string,
  filenameAuthor?: string,
): string[] {
  const structuredAuthors = cleanBookAuthors(extractedAuthors);
  if (structuredAuthors.length > 0) return structuredAuthors;
  if (derivedAuthor) {
    const resolvedAuthors = cleanBookAuthors(splitFilenameAuthors(derivedAuthor));
    if (resolvedAuthors.length > 0) return resolvedAuthors;
  }
  return filenameAuthor ? cleanBookAuthors(splitFilenameAuthors(filenameAuthor)) : [];
}

interface FileEntry { path: string; stat: Stats }

/**
 * Stream filesystem candidates instead of materialising a whole library. This
 * matters on network shares and million-file roots: hashing/extraction can
 * begin while later directories are still being enumerated.
 */
async function* walkBookFiles(
  dir: string,
  recursive: boolean,
  maxDepth = 10,
  depth = 0,
): AsyncGenerator<FileEntry> {
  if (depth > maxDepth) return;
  let handle: Awaited<ReturnType<typeof opendir>>;
  try {
    handle = await opendir(dir);
  } catch {
    return;
  }

  try {
    for await (const entry of handle) {
      const fullPath = join(dir, entry.name);
      try {
        if (entry.isDirectory()) {
          if (recursive) yield* walkBookFiles(fullPath, recursive, maxDepth, depth + 1);
          continue;
        }
        if (!entry.isFile()) continue;
        const ext = extname(entry.name).slice(1).toLowerCase();
        if (!BOOK_EXTENSIONS.has(ext)) continue;
        yield { path: fullPath, stat: statSync(fullPath) };
      } catch {
        // A network entry may disappear between enumeration and stat.
      }
    }
  } finally {
    try { await handle.close(); } catch { /* async iterator may have closed it */ }
  }
}

/**
 * Count importable paths without materialising the catalogue or opening book
 * contents. The filesystem scanner deliberately streams the expensive read
 * phase, but the UI needs an exact total to show percent and ETA. Directory
 * enumeration is comparatively cheap next to hashing hundreds of GiB.
 *
 * Language is known only after extraction, therefore the number represents
 * files to check rather than the smaller number that will pass that filter.
 */
async function countBookFiles(
  rootPath: string,
  recursive: boolean,
  options?: ScanOptions,
): Promise<number | undefined> {
  const limit = options?.limit && options.limit > 0 ? options.limit : Number.POSITIVE_INFINITY;
  let total = 0;

  const visit = async (dir: string, depth: number): Promise<void> => {
    if (depth > 10 || total >= limit) return;
    let handle: Awaited<ReturnType<typeof opendir>>;
    try {
      handle = await opendir(dir);
    } catch {
      return;
    }

    try {
      for await (const entry of handle) {
        if (total >= limit) break;
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (recursive) await visit(fullPath, depth + 1);
          continue;
        }
        if (!entry.isFile()) continue;
        const ext = extname(entry.name).slice(1).toLowerCase();
        if (!BOOK_EXTENSIONS.has(ext)) continue;
        const relPath = relative(rootPath, fullPath);
        if (classifyFilesystemCandidate(relPath).kind === 'material') continue;
        if (options?.formats && !options.formats.includes(ext.toUpperCase())) continue;
        total++;
      }
    } finally {
      try { await handle.close(); } catch { /* async iterator may have closed it */ }
    }
  };

  await visit(rootPath, 0);
  return total;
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

    return {
      valid: errors.length === 0,
      errors,
      warnings,
    };
  }

  async prepareScan(
    _sourceId: number,
    config: SourceConfig,
    options?: ScanOptions,
  ): Promise<ImportScanPlan> {
    const c = config as FilesystemSourceConfig;
    options?.onStage?.('Подсчёт файлов для оценки времени…');
    const totalItems = await countBookFiles(c.root_path, c.recursive !== false, options);

    return {
      sourceType: this.type,
      mode: 'bulk',
      isEmpty: totalItems === 0,
      totalItems,
      summary: totalItems == null
        ? 'Сканирование файлов…'
        : `Найдено файлов для проверки: ${totalItems.toLocaleString()}`,
    };
  }

  async *scan(
    sourceId: number,
    config: SourceConfig,
    options?: ScanOptions,
    preparedPlan?: ImportScanPlan,
  ): AsyncGenerator<ImportedBook> {
    const c = config as FilesystemSourceConfig;
    const rootPath = c.root_path;
    options?.onStage?.('Чтение файлов и извлечение метаданных…');

    // Hoist module imports outside the loop
    const { mapGenres, getGenreGroup } = await import('@/services/inpx/genreMap');

    const concurrency = metadataWorkerCount();
    const sem = new Semaphore(concurrency);
    const metadataPoolRef: { current: FilesystemMetadataWorkerPool | null } = { current: null };

    const extractInline = async (
      absFilePath: string,
      ext: string,
      existingCoverPath: string | undefined,
    ): Promise<FilesystemMetadataResult> => {
      const fileBuffer = await readFile(absFilePath);
      const md5 = createHash('md5').update(fileBuffer).digest('hex');
      try {
        const { extractMetadata } = await import('@/services/extractors');
        const file = new File([new Blob([fileBuffer])], basename(absFilePath), { type: getMimeType(ext) });
        const extracted = await extractMetadata(file, {
          filePath: absFilePath,
          coversPath: c.covers_path,
          buffer: fileBuffer,
          profile: 'import-fast',
          skipCover: !!existingCoverPath,
        });
        return {
          md5,
          metadata: {
            title: extracted.title || undefined,
            authors: extracted.authors || [],
            subjects: extracted.subjects || [],
            date: extracted.date || undefined,
            isbn: extracted.isbn || undefined,
            language: extracted.language || undefined,
            description: extracted.description || undefined,
            publisher: extracted.publisher || undefined,
            pageCount: extracted.pageCount || undefined,
            series: extracted.series || undefined,
            coverSavedPath: extracted.coverSavedPath || undefined,
          },
        };
      } catch (error) {
        return {
          md5,
          extractionError: error instanceof Error ? error.message : String(error),
        };
      }
    };

    const processFile = async ({ path: absFilePath, stat }: FileEntry): Promise<ImportedBook | null> => {
      await sem.acquire();
      try {
        const ext = extname(absFilePath).slice(1).toLowerCase();

        // Проверить существует ли уже обложка в covers_path перед извлечением
        const baseName = basename(absFilePath, extname(absFilePath));
        let existingCoverPath: string | undefined;
        if (c.covers_path) {
          for (const coverExt of ['jpg', 'jpeg', 'png', 'webp']) {
            const candidate = runtimeChildPath(c.covers_path, `${baseName}.${coverExt}`);
            if (runtimeFileExists(candidate)) {
              existingCoverPath = candidate;
              break;
            }
          }
        }

        let md5: string;
        let extractedMetadata: FilesystemExtractedMetadata | undefined;
        if (METADATA_EXTENSIONS.has(ext) && stat.size <= MAX_METADATA_FILE_SIZE) {
          let extraction: FilesystemMetadataResult;
          try {
            metadataPoolRef.current ??= new FilesystemMetadataWorkerPool(concurrency);
            extraction = await metadataPoolRef.current.run({
              filePath: absFilePath,
              fileName: basename(absFilePath),
              mimeType: getMimeType(ext),
              coversPath: c.covers_path,
              skipCover: !!existingCoverPath,
            });
          } catch {
            // Worker startup/crash must not lose a book. Fall back to the same
            // in-process path used before the pool was introduced.
            extraction = await extractInline(absFilePath, ext, existingCoverPath);
          }
          md5 = extraction.md5;
          extractedMetadata = extraction.metadata;
        } else {
          // Unsupported and very large files only need a streaming hash; this
          // keeps peak memory bounded and falls back to filename metadata.
          md5 = await hashFile(absFilePath);
        }

        let metadata: Partial<ImportedBook> & { coverSavedPath?: string } = {};
        if (extractedMetadata) {
          const subjects = extractedMetadata.subjects || [];
          const extractedYear = extractedMetadata.date
            ? parseInt(extractedMetadata.date.substring(0, 4)) || undefined
            : undefined;
          metadata = {
            title: extractedMetadata.title || undefined,
            authors: extractedMetadata.authors || [],
            year: extractedYear,
            isbn: extractedMetadata.isbn || undefined,
            language: extractedMetadata.language || undefined,
            description: extractedMetadata.description || undefined,
            genres: subjects.length > 0 ? mapGenres(subjects) : [],
            genreGroups: subjects.map(g => getGenreGroup(g)).filter(Boolean) as string[],
            publisher: extractedMetadata.publisher || undefined,
            pages: extractedMetadata.pageCount || undefined,
            series: extractedMetadata.series || undefined,
            coverSavedPath: extractedMetadata.coverSavedPath,
          };
        }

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

        const extractedAuthors = cleanBookAuthors(metadata.authors);
        const authors = resolveFilesystemAuthors(
          metadata.authors,
          resolvedTitle.derivedAuthor,
          filenameInfo.author,
        );

        const title = cleanBookTitle(resolvedTitle.title) ||
          cleanBookTitle(filenameInfo.title) ||
          cleanBookTitle(filenameFallback) ||
          resolvedTitle.title;
        const description = cleanBookDescription(metadata.description, title, authors);

        const relPath = relative(rootPath, absFilePath).replace(/\\/g, '/');
        const filesystemWorkKey = makeFilesystemWorkKey(relPath);
        const physicalFileIdentity = makePhysicalFileIdentity('filesystem', c, relPath);
        const resolvedCoverPath = metadata.coverSavedPath || existingCoverPath;
        const coverFilename = resolvedCoverPath
          ? parsePath(resolvedCoverPath).base
          : undefined;

        const filenameYear = resolvedTitle.derivedYear
          || filenameInfo.year
          || extractYearFromFilename(basename(absFilePath));
        // PDF CreationDate/ModDate describes the file production workflow, not
        // the publication. It used to override filename evidence and produced
        // historic junk years such as 1601 in the imported catalogue.
        const structuredYear = ['epub', 'fb2', 'fbz'].includes(ext) ? metadata.year : undefined;
        const year = structuredYear || filenameYear;

        // A folder is organisation, not a bibliographic series. Keep only a
        // series explicitly supplied by a structured container.
        const extractorSeries = metadata.series;
        const series = extractorSeries;

        // Относительные папки для создания категорий (без имени файла)
        const folderPath = relPath.includes('/') ? relPath.substring(0, relPath.lastIndexOf('/')) : undefined;
        const structuredContainer = ['epub', 'fb2', 'fbz'].includes(ext);
        const fieldProvenance = {
          title: structuredContainer && extractedMetadata?.title ? `${ext}-structured` : resolvedTitle.source,
          authors: structuredContainer && extractedAuthors.length > 0 ? `${ext}-structured` : 'filename',
          year: structuredYear ? `${ext}-structured` : filenameYear ? 'filename' : undefined,
          isbn: extractedMetadata?.isbn ? `${ext}-structured` : undefined,
          language: extractedMetadata?.language ? `${ext}-extractor` : undefined,
          publisher: extractedMetadata?.publisher ? `${ext}-extractor` : undefined,
          series: structuredContainer && extractedMetadata?.series ? `${ext}-structured` : undefined,
        };
        const metadataObservation = {
          extractor: extractedMetadata ? ext : 'filename',
          observedTitle: extractedMetadata?.title,
          resolvedTitle: title,
          observedAuthors: extractedAuthors,
          // Only structured container metadata and filename evidence can be
          // publication years. PDF dates are technical provenance and stay in
          // `technicalDate` below.
          observedYear: structuredYear || filenameYear,
          technicalDate: ext === 'pdf' ? extractedMetadata?.date : undefined,
          isbn: extractedMetadata?.isbn,
          language: extractedMetadata?.language,
          publisher: extractedMetadata?.publisher,
          description: extractedMetadata?.description,
          series: extractedMetadata?.series,
          pages: extractedMetadata?.pageCount,
          fieldProvenance,
        };

        const book: ImportedBook = {
          title,
          authors,
          year,
          isbn: metadata.isbn,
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
            relativePath: relPath,
            filesystemWorkKey,
            physicalFileIdentity,
            extractedDate: extractedMetadata?.date,
            technicalPdfDate: ext === 'pdf' ? extractedMetadata?.date : undefined,
            metadataObservation,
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

    // Process short discovery windows, keeping order inside a window without
    // keeping the source tree itself in memory.
    const BATCH = 16;
    // Count inspected files, not just yielded books: a language filter is
    // evaluated only after metadata was read from the file.
    let inspected = 0;
    const total = preparedPlan?.totalItems ?? options?.limit ?? 0;
    let skippedMaterials = 0;
    let accepted = 0;
    let pending: FileEntry[] = [];

    const flush = async (): Promise<Array<ImportedBook | null>> => {
      if (pending.length === 0) return [];
      const batch = pending;
      pending = [];
      return Promise.all(batch.map(processFile));
    };

    try {
      for await (const file of walkBookFiles(rootPath, c.recursive !== false)) {
        const relPath = relative(rootPath, file.path);
        if (classifyFilesystemCandidate(relPath).kind === 'material') {
          skippedMaterials++;
          continue;
        }
        const format = extname(file.path).slice(1).toUpperCase();
        if (options?.formats && !options.formats.includes(format)) continue;
        if (options?.limit && accepted >= options.limit) break;
        accepted++;
        pending.push(file);
        if (pending.length < BATCH) continue;

        const results = await flush();
        for (const book of results) {
          inspected++;
          options?.onProgress?.(inspected, total);
          if (!book) continue;
          yield book;
        }
      }

      const results = await flush();
      for (const book of results) {
        inspected++;
        options?.onProgress?.(inspected, total);
        if (!book) continue;
        yield book;
      }
      if (skippedMaterials > 0) {
        options?.onStage?.(`Пропущено вспомогательных файлов: ${skippedMaterials}`);
      }
    } finally {
      await metadataPoolRef.current?.close();
    }
  }

  async getFileContent(config: SourceConfig, filePath: string): Promise<Buffer> {
    const c = config as FilesystemSourceConfig;
    return readFileSync(resolveRealPath(c.root_path, filePath));
  }

  async getFileStream(config: SourceConfig, filePath: string): Promise<FileContentStream> {
    const c = config as FilesystemSourceConfig;
    const match = filePath.match(/^fs:\/\/\d+\/(.+)$/);
    const realPath = match
      ? resolvePathInRoot(c.root_path, match[1])
      : filePath;
    return openLocalFileStream(realPath, match ? c.root_path : undefined);
  }

  async getCover(config: SourceConfig, book: ImportedBook): Promise<Buffer | null> {
    if (book.coverData) return book.coverData;

    const c = config as FilesystemSourceConfig;
    const name = basename(book.filePath, extname(book.filePath));
    const format = extname(book.filePath).slice(1).toLowerCase();

    // Check covers directory for pre-existing cover file
    if (c.covers_path) {
      for (const ext of ['jpg', 'jpeg', 'png', 'webp']) {
        const coverPath = runtimeChildPath(c.covers_path, `${name}.${ext}`);
        if (runtimeFileExists(coverPath)) {
          return runtimeReadFileSync(coverPath);
        }
      }
    }

    // Check main data/covers cache (saved by a previous extraction)
    if (book.md5) {
      const coversDir = join(/*turbopackIgnore: true*/ getDataDir(), 'covers');
      const cachedPath = runtimeChildPath(coversDir, `${book.md5}.jpg`);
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
            writeFileSync(runtimeChildPath(c.covers_path, `${name}.jpg`), coverBuf);
          } catch { /* ignore save error */ }
        } else if (book.md5) {
          try {
            const coversDir = join(/*turbopackIgnore: true*/ getDataDir(), 'covers');
            if (!existsSync(coversDir)) mkdirSync(coversDir, { recursive: true });
            writeFileSync(runtimeChildPath(coversDir, `${book.md5}.jpg`), coverBuf);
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
          writeFileSync(runtimeChildPath(c.covers_path, `${name}.jpg`), coverBuf);
        } catch { /* ignore save error */ }
      } else if (book.md5) {
        try {
          const coversDir = join(/*turbopackIgnore: true*/ getDataDir(), 'covers');
          if (!existsSync(coversDir)) mkdirSync(coversDir, { recursive: true });
          writeFileSync(runtimeChildPath(coversDir, `${book.md5}.jpg`), coverBuf);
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
