import type { SourceConfig, InpxSourceConfig } from '@/types/library';
import type { BookImporter, ImportedBook, ValidationResult, ScanOptions, FileContentOptions } from './types';
import { readInpxBuffer, extractInpxEntries } from '@/services/inpx/extractor';
import { parseInpxLine } from '@/services/inpx/parser';
import { mapGenres, getGenreGroup } from '@/services/inpx/genreMap';
import { sourceService } from '@/services/sourceService';
import { existsSync, readFileSync } from 'fs';
import { mkdir, readdir, readFile, rm } from 'fs/promises';
import { join, extname, basename } from 'path';
import { tmpdir } from 'os';
import { execFile, execFileSync } from 'child_process';
import { promisify } from 'util';
import { restoreFb2Images } from '@/services/inpxImageRestoreService';

const execFileAsync = promisify(execFile);

/** Parse annotation XML file, returns map of filename → annotation text */
function parseAnnotationsXml(xml: string): Map<string, string> {
  const result = new Map<string, string>();
  const fileRegex = /<file\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/file>/g;
  let match;
  while ((match = fileRegex.exec(xml)) !== null) {
    const filename = match[1];
    const content = match[2];
    const paragraphs: string[] = [];
    const pRegex = /<p>([\s\S]*?)<\/p>/g;
    let pMatch;
    while ((pMatch = pRegex.exec(content)) !== null) {
      const text = pMatch[1].trim();
      if (text) paragraphs.push(text);
    }
    if (paragraphs.length > 0) {
      result.set(filename, paragraphs.join('\n'));
    }
  }
  return result;
}

/**
 * Load annotations from etc/annotations.7z in the archives directory.
 * Returns map of archiveFolderName (without extension) → Map<bookFilename, annotationText>.
 */
async function loadAnnotations(archivesPath: string, log: (msg: string) => void): Promise<Map<string, Map<string, string>>> {
  const annotationsPath = join(archivesPath, 'etc', 'annotations.7z');
  const result = new Map<string, Map<string, string>>();

  if (!existsSync(annotationsPath)) return result;

  log(`loading annotations from ${annotationsPath}`);
  const { path7za } = await import('7zip-bin');
  const tmpDir = join(tmpdir(), `book-lib-ann-${Date.now()}`);
  await mkdir(tmpDir, { recursive: true });

  try {
    // Async extraction — does not block the event loop, runs concurrently with INPX read
    await execFileAsync(path7za, ['e', annotationsPath, `-o${tmpDir}`, '-y'], { maxBuffer: 512 * 1024 * 1024 });

    // Read + parse all XML files in parallel
    const files = await readdir(tmpDir);
    const entries = await Promise.all(
      files.map(async (file) => {
        try {
          const xml = await readFile(join(tmpDir, file), 'utf-8');
          const folderKey = file.replace(/\.(7z|zip)$/i, '');
          return [folderKey, parseAnnotationsXml(xml)] as const;
        } catch { return null; }
      })
    );
    for (const entry of entries) {
      if (entry) result.set(entry[0], entry[1]);
    }
    log(`annotations loaded: ${result.size} archive folders`);
  } catch (err) {
    log(`WARNING: failed to load annotations: ${err}`);
  } finally {
    try { await rm(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  return result;
}

export class InpxImporter implements BookImporter {
  readonly type = 'inpx';

  async validate(config: SourceConfig): Promise<ValidationResult> {
    const c = config as InpxSourceConfig;
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!c.inpx_file) {
      errors.push('inpx_file is required');
    } else if (!existsSync(c.inpx_file)) {
      errors.push(`inpx_file not found: ${c.inpx_file}`);
    }

    if (!c.archives_path) {
      errors.push('archives_path is required');
    } else if (!existsSync(c.archives_path)) {
      errors.push(`archives_path not found: ${c.archives_path}`);
    }

    if (c.covers_archive && !existsSync(c.covers_archive)) {
      warnings.push(`covers_archive not found: ${c.covers_archive}`);
    }

    if (c.covers_path && !existsSync(c.covers_path)) {
      warnings.push(`covers_path not found: ${c.covers_path}`);
    }

    return { valid: errors.length === 0, errors, warnings };
  }

  async *scan(sourceId: number, config: SourceConfig, options?: ScanOptions): AsyncGenerator<ImportedBook> {
    const c = config as InpxSourceConfig;

    const t0 = Date.now();
    const log = (msg: string) => {
      const s = Math.floor((Date.now() - t0) / 1000);
      const ts = s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
      console.log(`[INPX] ${ts} — ${msg}`);
    };

    // Run annotation loading and INPX file reading+decompression concurrently
    options?.onStage?.('Чтение INPX...');
    log(`reading INPX + annotations in parallel...`);
    const [annotations, { buffer: inpxBuffer }] = await Promise.all([
      loadAnnotations(c.archives_path, log),
      readInpxBuffer(c.inpx_file),
    ]);
    log(`INPX loaded: ${(inpxBuffer.length / 1024 / 1024).toFixed(1)} MB, extracting entries...`);

    // Decompress ZIP once — all .inp content is now in memory
    const allEntries = await extractInpxEntries(inpxBuffer);
    log(`extracted ${allEntries.length} inp files`);

    // Load cache for incremental import
    const cache = new Map<string, string>();
    if (options?.incremental) {
      log('loading incremental cache...');
      const cached = sourceService.getInpxCache(sourceId);
      for (const entry of cached) {
        cache.set(entry.inpFilename, entry.contentHash);
      }
      log(`incremental cache: ${cache.size} entries`);
    }

    // Single pass over already-decompressed content: filter + count lines
    options?.onStage?.('Подсчёт записей...');
    let totalLines = 0;
    const entriesToProcess: typeof allEntries = [];
    for (const entry of allEntries) {
      if (options?.incremental && cache.get(entry.filename) === entry.contentHash) continue;
      const raw = entry.content;
      for (let i = 0; i < raw.length; i++) {
        if (raw[i] === '\n' && i > 0 && raw[i - 1] !== '\n') totalLines++;
      }
      if (raw.length > 0 && raw[raw.length - 1] !== '\n') totalLines++;
      entriesToProcess.push(entry);
    }
    log(`~${totalLines.toLocaleString()} records to process`);
    options?.onProgress?.(0, totalLines);
    options?.onStage?.('Импорт книг...');

    let processed = 0;
    let inpCount = 0;
    let lastLogTime = Date.now();

    for (const entry of entriesToProcess) {
      // extractInpxEntries already strips .inp suffix from filename
      // and provides contentHash — use entry directly
      const { filename: folder, content, contentHash } = entry;
      inpCount++;

      // Incremental: check content hash
      if (options?.incremental && cache.get(folder) === contentHash) {
        continue; // Already imported, unchanged
      }

      const lines = content.split('\n').filter(Boolean);

      let inpBookCount = 0;
      for (const line of lines) {
        if (options?.limit && processed >= options.limit) break;

        try {
          const record = parseInpxLine(line, folder);
          if (!record || !record.title) continue;

          // Skip deleted records
          if (record.isDeleted) continue;

          // Format filter
          const format = record.extension.toLowerCase();
          if (options?.formats && !options.formats.includes(format.toUpperCase())) continue;

          // Language filter
          if (options?.languages && record.language && !options.languages.includes(record.language.toLowerCase())) continue;

          const authorNames = record.authors
            .map(a => [a.lastName, a.firstName, a.middleName].filter(Boolean).join(' '))
            .filter(Boolean);

          const genres = mapGenres(record.genres);
          const virtualPath = `inpx://${sourceId}/${folder}/${record.fileName}.${record.extension}`;

          const fileKey = `${record.fileName}.${record.extension}`;
          const description = annotations.get(folder)?.get(fileKey);

          const book: ImportedBook = {
            title: record.title,
            authors: authorNames,
            year: record.year || undefined,
            description,
            language: record.language || undefined,
            series: record.series || undefined,
            seriesIndex: record.seriesNumber || undefined,
            genres,
            genreFb2Codes: record.genres,
            genreGroups: record.genres.map(g => getGenreGroup(g)).filter(Boolean) as string[],
            keywords: record.keywords || [],
            format: record.extension.toLowerCase(),
            filePath: virtualPath,
            fileSize: record.size || undefined,
            rating: record.rate || undefined,
            sourceMetadata: {
              libId: record.libId,
              folder,
              filename: record.fileName,
              insideNo: record.insideNo,
              rate: record.rate,
            },
          };

          processed++;
          inpBookCount++;
          options?.onProgress?.(processed, totalLines);

          yield book;
        } catch { /* skip malformed lines */ }
      }

      // Update cache for this inp file
      sourceService.upsertInpxCache(sourceId, folder, contentHash, inpBookCount);

      // Periodic log (every 10s) with %, speed, ETA
      const now = Date.now();
      if (now - lastLogTime >= 10000) {
        const elapsed = (now - t0) / 1000;
        const speed = elapsed > 0 ? processed / elapsed : 0;
        const pct = totalLines > 0 ? Math.round(processed / totalLines * 100) : 0;
        const etaSec = speed > 0 && totalLines > 0 ? Math.round((totalLines - processed) / speed) : 0;
        const etaStr = etaSec > 60 ? `${Math.floor(etaSec / 60)}m ${etaSec % 60}s` : `${etaSec}s`;
        log(
          `inp #${inpCount} | ${processed.toLocaleString()} / ${totalLines.toLocaleString()} (${pct}%) | ` +
          `${Math.round(speed).toLocaleString()} кн/с | ETA ~${etaStr}`
        );
        lastLogTime = now;
      }
    }
    log(`done — ${inpCount} inp files, ${processed.toLocaleString()} books yielded`);
  }

  async getFileContent(config: SourceConfig, filePath: string, options?: FileContentOptions): Promise<Buffer> {
    const c = config as InpxSourceConfig;

    // Parse virtual path: inpx://sourceId/folder/filename.ext
    const match = filePath.match(/^inpx:\/\/\d+\/(.+?)\/(.+)$/);
    if (!match) throw new Error(`Invalid INPX file path: ${filePath}`);

    const [, folder, fileName] = match;

    // Try ZIP archive first
    const zipPath = join(c.archives_path, `${folder}.zip`);
    console.log(`[inpxImporter.getFileContent] looking for folder="${folder}" fileName="${fileName}"`);
    console.log(`[inpxImporter.getFileContent] ZIP path: "${zipPath}" exists=${existsSync(zipPath)}`);

    if (existsSync(zipPath)) {
      const { ZipReader, BlobReader, Uint8ArrayWriter } = await import('@zip.js/zip.js');
      const zipData = readFileSync(zipPath);
      const blob = new Blob([zipData]);
      const reader = new ZipReader(new BlobReader(blob));
      const entries = await reader.getEntries();
      console.log(`[inpxImporter.getFileContent] ZIP entries count=${entries.length}`);

      for (const entry of entries) {
        if (entry.filename === fileName && !entry.directory && 'getData' in entry) {
          const writer = new Uint8ArrayWriter();
          const data = await (entry as any).getData(writer);
          await reader.close();
          return this.maybeRestoreImages(Buffer.from(data), c, folder, fileName, options);
        }
      }
      await reader.close();
      console.warn(`[inpxImporter.getFileContent] "${fileName}" not found inside ZIP`);
    }

    // Try 7z archive
    const sevenZPath = join(c.archives_path, `${folder}.7z`);
    console.log(`[inpxImporter.getFileContent] 7z path: "${sevenZPath}" exists=${existsSync(sevenZPath)}`);

    if (existsSync(sevenZPath)) {
      try {
        const { path7za } = await import('7zip-bin');
        // Extract file to stdout: 7za e archive.7z fileName -so
        const data = execFileSync(path7za, ['e', sevenZPath, fileName, '-so'], { maxBuffer: 256 * 1024 * 1024 });
        console.log(`[inpxImporter.getFileContent] extracted ${data.length} bytes from 7z`);
        return this.maybeRestoreImages(data, c, folder, fileName, options);
      } catch (err) {
        console.error(`[inpxImporter.getFileContent] 7z extraction failed:`, err);
        throw new Error(`Failed to extract "${fileName}" from 7z archive: ${err}`);
      }
    }

    // List what archives are actually present for debugging
    try {
      const { readdirSync } = await import('fs');
      const files = readdirSync(c.archives_path).filter(f => f.startsWith(folder) || f.includes(folder));
      console.error(`[inpxImporter.getFileContent] no archive found for folder="${folder}". Nearby files: ${JSON.stringify(files)}`);
    } catch { /* ignore */ }

    throw new Error(`File not found in archive: ${filePath}`);
  }

  /**
   * For FB2 files: restores images from covers/ and images/ archives.
   * For other formats: returns the buffer unchanged.
   */
  private async maybeRestoreImages(
    content: Buffer,
    c: InpxSourceConfig,
    folder: string,
    fileName: string,
    options?: FileContentOptions,
  ): Promise<Buffer> {
    const ext = extname(fileName).slice(1).toLowerCase();
    if (ext !== 'fb2') return content;

    const bookId = basename(fileName, extname(fileName));
    return restoreFb2Images(content, {
      archivesPath: c.archives_path,
      folder,
      bookId,
      coversPath: c.covers_path,
      imagesPath: c.images_path,
      includeCover: options?.includeCover ?? false,
    });
  }

  async getCover(config: SourceConfig, book: ImportedBook): Promise<Buffer | null> {
    const c = config as InpxSourceConfig;

    if (!c.covers_archive) return null;

    // Try to find cover in covers archive
    // Typical naming: {libId}.jpg or {md5}.jpg
    const libId = book.sourceMetadata?.libId;
    if (!libId) return null;

    if (existsSync(c.covers_archive)) {
      try {
        const { ZipReader, BlobReader, Uint8ArrayWriter } = await import('@zip.js/zip.js');
        const zipData = readFileSync(c.covers_archive);
        const blob = new Blob([zipData]);
        const reader = new ZipReader(new BlobReader(blob));
        const entries = await reader.getEntries();

        for (const entry of entries) {
          if (entry.filename.startsWith(libId) && !entry.directory && 'getData' in entry) {
            const writer = new Uint8ArrayWriter();
            const data = await (entry as any).getData(writer);
            await reader.close();
            return Buffer.from(data);
          }
        }
        await reader.close();
      } catch { /* cover extraction failed */ }
    }

    return null;
  }
}
