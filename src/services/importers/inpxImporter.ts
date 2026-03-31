import type { SourceConfig, InpxSourceConfig } from '@/types/library';
import type { BookImporter, ImportedBook, ValidationResult, ScanOptions, FileContentOptions } from './types';
import { readInpxBuffer, extractInpxEntries } from '@/services/inpx/extractor';
import { parseInpxLine } from '@/services/inpx/parser';
import { mapGenres, getGenreGroup } from '@/services/inpx/genreMap';
import { sourceService } from '@/services/sourceService';
import { existsSync, readFileSync } from 'fs';
import { join, extname, basename } from 'path';
import { execFileSync } from 'child_process';
import { restoreFb2Images } from '@/services/inpxImageRestoreService';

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

    log(`reading INPX file: ${c.inpx_file}`);
    const { buffer: inpxBuffer } = await readInpxBuffer(c.inpx_file);
    log(`INPX loaded: ${(inpxBuffer.length / 1024 / 1024).toFixed(1)} MB, extracting entries...`);
    const entries = extractInpxEntries(inpxBuffer);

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

    let processed = 0;
    let totalEstimate = 0;
    let inpCount = 0;
    let lastLogTime = Date.now();

    for await (const entry of entries) {
      // extractInpxEntries already strips .inp suffix from filename
      // and provides contentHash — use entry directly
      const { filename: folder, content, contentHash } = entry;
      inpCount++;

      // Incremental: check content hash
      if (options?.incremental && cache.get(folder) === contentHash) {
        continue; // Already imported, unchanged
      }

      const lines = content.split('\n').filter(Boolean);
      totalEstimate += lines.length;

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

          const book: ImportedBook = {
            title: record.title,
            authors: authorNames,
            year: record.year || undefined,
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
          options?.onProgress?.(processed, totalEstimate);

          yield book;
        } catch { /* skip malformed lines */ }
      }

      // Update cache for this inp file
      sourceService.upsertInpxCache(sourceId, folder, contentHash, inpBookCount);

      // Periodic log (every 10s)
      const now = Date.now();
      if (now - lastLogTime >= 10000) {
        log(`inp #${inpCount} "${folder}": ${lines.length} lines, ${inpBookCount} yielded | total: ${processed.toLocaleString()}`);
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
