import type { SourceConfig, FilesystemSourceConfig } from '@/types/library';
import type { BookImporter, ImportedBook, ValidationResult, ScanOptions } from './types';
import { readdirSync, statSync, readFileSync, existsSync } from 'fs';
import { join, extname, basename, relative } from 'path';
import { createHash } from 'crypto';

const BOOK_EXTENSIONS = new Set([
  'epub', 'fb2', 'fbz', 'pdf', 'mobi', 'azw', 'azw3', 'cbz',
  'txt', 'md', 'djvu', 'doc', 'docx', 'rtf', 'htm', 'html',
]);

/** Recursively collect book files */
function collectFiles(dir: string, recursive: boolean, maxDepth = 10, depth = 0): string[] {
  if (depth > maxDepth) return [];
  const files: string[] = [];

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
          files.push(fullPath);
        }
      }
    } catch { /* skip inaccessible */ }
  }

  return files;
}

/** Compute MD5 hash of a file */
function md5File(filePath: string): string {
  const data = readFileSync(filePath);
  return createHash('md5').update(data).digest('hex');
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
    const files = collectFiles(rootPath, c.recursive !== false);

    let processed = 0;
    const total = options?.limit ? Math.min(files.length, options.limit) : files.length;

    for (const absFilePath of files) {
      if (options?.limit && processed >= options.limit) break;

      const ext = extname(absFilePath).slice(1).toLowerCase();
      const format = ext.toUpperCase();

      // Format filter
      if (options?.formats && !options.formats.includes(format)) continue;

      try {
        const stat = statSync(absFilePath);
        const md5 = md5File(absFilePath);

        // Extract metadata from file (server-side: use file buffer)
        let metadata: Partial<ImportedBook> = {};
        try {
          const fileBuffer = readFileSync(absFilePath);
          const blob = new Blob([fileBuffer]);
          const file = new File([blob], basename(absFilePath), { type: getMimeType(ext) });

          const { extractMetadata } = await import('@/services/extractors');
          const extracted = await extractMetadata(file);
          if (extracted) {
            const { mapGenres, getGenreGroup } = await import('@/services/inpx/genreMap');
            const subjects = extracted.subjects || [];
            metadata = {
              title: extracted.title || undefined,
              authors: extracted.authors || [],
              language: extracted.language || undefined,
              description: extracted.description || undefined,
              genres: subjects.length > 0 ? mapGenres(subjects) : [],
              genreGroups: subjects.map(g => getGenreGroup(g)).filter(Boolean) as string[],
              publisher: extracted.publisher || undefined,
            };
            // Convert cover Blob to Buffer for saving to disk
            if (extracted.coverImage) {
              try {
                const arrayBuffer = await extracted.coverImage.arrayBuffer();
                metadata.coverData = Buffer.from(arrayBuffer);
              } catch { /* cover conversion failed */ }
            }
          }
        } catch { /* metadata extraction failed, use filename */ }

        const title = metadata.title || basename(absFilePath, extname(absFilePath))
          .replace(/[_\-\.]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();

        // Virtual path: fs://sourceId/relative/path — resolved via config.root_path at read time
        const relPath = relative(rootPath, absFilePath).replace(/\\/g, '/');
        const virtualPath = `fs://${sourceId}/${relPath}`;

        const book: ImportedBook = {
          title,
          authors: metadata.authors || [],
          year: metadata.year,
          description: metadata.description,
          language: metadata.language,
          publisher: metadata.publisher,
          genres: metadata.genres,
          genreGroups: metadata.genreGroups,
          format: ext,
          filePath: virtualPath,
          fileSize: stat.size,
          md5,
          coverData: metadata.coverData,
          sourceMetadata: {
            originalFilename: basename(absFilePath),
            fileMtime: Math.floor(stat.mtimeMs / 1000),
          },
        };

        // Language filter
        if (options?.languages && book.language && !options.languages.includes(book.language)) continue;

        processed++;
        options?.onProgress?.(processed, total);

        yield book;
      } catch { /* skip problematic files */ }
    }
  }

  async getFileContent(config: SourceConfig, filePath: string): Promise<Buffer> {
    const c = config as FilesystemSourceConfig;
    // Virtual path: fs://sourceId/relative/path
    const match = filePath.match(/^fs:\/\/\d+\/(.+)$/);
    if (match) {
      return readFileSync(join(c.root_path, match[1]));
    }
    // Backward compat: real path stored before virtual paths were introduced
    return readFileSync(filePath);
  }

  async getCover(config: SourceConfig, book: ImportedBook): Promise<Buffer | null> {
    if (book.coverData) return book.coverData;

    // Check covers directory
    const c = config as FilesystemSourceConfig;
    if (c.covers_path) {
      const name = basename(book.filePath, extname(book.filePath));
      for (const ext of ['jpg', 'jpeg', 'png', 'webp']) {
        const coverPath = join(c.covers_path, `${name}.${ext}`);
        if (existsSync(coverPath)) {
          return readFileSync(coverPath);
        }
      }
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
