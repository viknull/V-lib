import type { SourceConfig, CatalogDbSourceConfig } from '@/types/library';
import type {
  BookImporter,
  ImportedBook,
  ValidationResult,
  ScanOptions,
  FileContentStream,
  ImportScanPlan,
} from './types';
import { openLocalFileStream, resolvePathInRoot } from './fileStreaming';
import { existsSync, readFileSync, statSync } from 'fs';
import { basename } from 'path';
import { readCover } from '@/services/catalogDbCoverService';
import Database from 'better-sqlite3';
import { cleanBookAuthors, cleanBookDescription, cleanBookTitle } from './metadataNormalize';
import { makePhysicalFileIdentity } from '../import/physicalFileIdentity';

const CATALOG_BOOK_FORMATS = new Set([
  'epub', 'fb2', 'fbz', 'pdf', 'mobi', 'azw', 'azw3', 'cbz',
  'txt', 'md', 'djvu', 'doc', 'docx', 'rtf', 'htm', 'html',
]);
const CATALOG_FORMAT_ALIASES: Record<string, string> = {
  djv: 'djvu',
};

interface CatalogScanFilters {
  formats: Set<string> | null;
  languages: Set<string> | null;
}

interface CatalogFileInfo {
  relativePath: string;
  size: number;
  mtime: number;
}

function normalizeCatalogFormat(raw: unknown): string | null {
  const candidate = String(raw || 'pdf').trim().replace(/^\./, '').toLowerCase();
  const format = CATALOG_FORMAT_ALIASES[candidate] || candidate;
  return CATALOG_BOOK_FORMATS.has(format) ? format : null;
}

function makeScanFilters(options?: ScanOptions): CatalogScanFilters {
  const formats = options?.formats
    ? new Set(options.formats.map(normalizeCatalogFormat).filter((format): format is string => !!format))
    : null;
  const languages = options?.languages
    ? new Set(options.languages.map(language => language.trim().toLowerCase()).filter(Boolean))
    : null;
  return { formats, languages };
}

function rowLanguage(row: any): string {
  return String(row.language || row.lang_detected || '').trim().toLowerCase();
}

// ─── Compound title parser ──────────────────────────────────────────────────
// Many catalog.db entries have author/year embedded in the title, e.g.:
//   "Программирование квантовых компьютеров - Химено-Сеговиа М. и др. (2021)"
//   "Microsoft ASP.NET 4 - Мэтью Мак-Дональд, Марио Шпушта"
//   "Глубокое обучение с точки зрения практика Гибсон, Паттерсон"

/** Words that indicate the string is a subtitle, NOT an author name */
const SUBTITLE_RE = /(?:практическ|введение|руководство|пособие|курс|часть|основы|методы|решени|сборник|задач[аи]?|учебн|справочн|серия|подборк|том[аы]?|способ|очень|полн|лучш|мир |от |для |к |по |архив )/i;

/** Check if a string looks like author names rather than a subtitle */
function looksLikeAuthors(s: string): boolean {
  if (!s || s.length > 120 || s.length < 3) return false;
  // Starts with lowercase → subtitle
  if (/^[а-яa-z]/.test(s)) return false;
  // Contains brackets → collection info
  if (s.includes('[')) return false;
  // Contains subtitle keywords → subtitle
  if (SUBTITLE_RE.test(s)) return false;

  // Positive: has initials like "М." or "А.Б."
  if (/[А-ЯA-Z]\./.test(s)) return true;
  // Positive: "и др." pattern
  if (/и\s+др/i.test(s)) return true;
  // Positive: comma-separated capitalized names (2+)
  const parts = s.split(/[,;]/).map(p => p.trim()).filter(Boolean);
  if (parts.length >= 2 && parts.every(p => /^[А-ЯA-Z]/.test(p) && p.length < 40)) return true;
  // Positive: 1-4 capitalized words (like "Иванов Пётр" or "John Smith")
  const words = s.split(/\s+/);
  if (words.length >= 1 && words.length <= 4 &&
      words.every(w => /^[А-ЯA-Z]/.test(w) || /^(и|де|ван|фон|аль)$/i.test(w))) return true;

  return false;
}

/** Split author string into individual names */
function splitAuthors(s: string): string[] {
  return s.replace(/\s*и\s+др\.?\s*$/i, '').trim()
    .split(/[,;]/)
    .map(a => a.trim())
    .filter(a => a.length > 1);
}

function normName(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/**
 * Parse compound title that may contain embedded author and year.
 * Only extracts when confident — prefers leaving data as-is over wrong parsing.
 */
function parseCompoundTitle(
  rawTitle: string,
  existingAuthors: string[],
  existingYear?: number,
): { title: string; authors: string[]; year?: number } {
  let title = rawTitle.trim();
  let authors = [...existingAuthors];
  let year = existingYear;

  // 1. Extract year from "(YYYY)" at end of title
  const yearMatch = title.match(/\((\d{4})\)\s*$/);
  if (yearMatch && !year) {
    const y = parseInt(yearMatch[1], 10);
    if (y >= 1900 && y <= 2030) {
      year = y;
      title = title.slice(0, yearMatch.index!).trim();
    }
  }

  // Skip author extraction if authors already known
  if (authors.length > 0) {
    const dashIdx = title.indexOf(' - ');
    if (dashIdx > 2) {
      const left = title.slice(0, dashIdx).trim();
      const right = title.slice(dashIdx + 3).trim();
      const leftNorm = normName(left);
      if (right && authors.some(author => normName(author) === leftNorm)) {
        title = right;
      }
    }
    return { title, authors, year };
  }

  // 2. Try splitting on last " - " to extract author
  const dashIdx = title.lastIndexOf(' - ');
  if (dashIdx > 5) {
    const left = title.slice(0, dashIdx).trim();
    const right = title.slice(dashIdx + 3).trim();
    if (right && looksLikeAuthors(right)) {
      title = left;
      authors = splitAuthors(right);
      return { title, authors, year };
    }
    if (left && looksLikeAuthors(left) && !SUBTITLE_RE.test(right)) {
      title = right;
      authors = splitAuthors(left);
      return { title, authors, year };
    }
  }

  // 3. Trailing comma-separated surnames (no separator):
  //    "...задач Ляшко, Боярчук, Гай, Головач"
  //    Match 2+ comma-separated capitalized Cyrillic words at the very end.
  const trailingNames = title.match(
    /\s+([А-ЯA-Z][а-яa-zА-ЯA-Z-]+(?:\s+[А-ЯA-Z]\.(?:[А-ЯA-Z]\.)?)?(?:,\s*[А-ЯA-Z][а-яa-zА-ЯA-Z-]+(?:\s+[А-ЯA-Z]\.(?:[А-ЯA-Z]\.)?)?)+)\s*$/
  );
  if (trailingNames) {
    const candidate = trailingNames[1];
    if (!SUBTITLE_RE.test(candidate) && candidate.length < 100) {
      title = title.slice(0, trailingNames.index!).trim();
      authors = splitAuthors(candidate);
      return { title, authors, year };
    }
  }

  return { title, authors, year };
}

/**
 * catalog.db (SQLite) importer — reads from the existing catalog.db format.
 *
 * Tables: books, authors, tags, book_authors, book_tags
 * Also references flib_matches and libgen_matches for cross-linking.
 */
export class CatalogDbImporter implements BookImporter {
  readonly type = 'catalog_db';

  private matchesFilters(row: any, filters: CatalogScanFilters): string | null {
    const format = normalizeCatalogFormat(row.file_ext);
    if (!format) return null;
    if (filters.formats && !filters.formats.has(format)) return null;

    const language = rowLanguage(row);
    // Keep unknown-language records in a scoped import: excluding them would
    // make a language filter silently discard metadata that the source lacks.
    if (filters.languages && language && !filters.languages.has(language)) return null;
    return format;
  }

  private inspectFile(config: CatalogDbSourceConfig, fileName: unknown): CatalogFileInfo | null {
    if (typeof fileName !== 'string' || !fileName.trim()) return null;
    const relativePath = fileName.trim().replace(/\\/g, '/');
    try {
      const fullPath = resolvePathInRoot(config.books_path, relativePath);
      const stat = statSync(fullPath);
      if (!stat.isFile()) return null;
      return {
        relativePath,
        size: stat.size,
        mtime: Math.floor(stat.mtimeMs),
      };
    } catch {
      return null;
    }
  }

  private countImportableRows(
    extDb: Database.Database,
    config: CatalogDbSourceConfig,
    options?: ScanOptions,
  ): number {
    const filters = makeScanFilters(options);
    const limit = options?.limit;
    let lastId = 0;
    let accepted = 0;

    while (true) {
      const rows = extDb.prepare(`
        SELECT id, file_name, file_ext, language, lang_detected
        FROM books
        WHERE duplicate_of IS NULL AND id > ?
        ORDER BY id
        LIMIT 5000
      `).all(lastId) as any[];
      if (rows.length === 0) return accepted;

      for (const row of rows) {
        if (!this.matchesFilters(row, filters)) continue;
        if (!this.inspectFile(config, row.file_name)) continue;
        accepted++;
        if (limit && accepted >= limit) return accepted;
      }
      lastId = rows[rows.length - 1].id;
    }
  }

  async validate(config: SourceConfig): Promise<ValidationResult> {
    const c = config as CatalogDbSourceConfig;
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!c.db_path) {
      errors.push('db_path is required');
    } else if (!existsSync(c.db_path)) {
      errors.push(`db_path not found: ${c.db_path}`);
    }

    if (!c.books_path) {
      errors.push('books_path is required');
    } else if (!existsSync(c.books_path)) {
      errors.push(`books_path not found: ${c.books_path}`);
    }

    if (errors.length > 0) return { valid: false, errors, warnings };

    try {
      const extDb = new Database(c.db_path, { readonly: true });
      const count = (extDb.prepare('SELECT COUNT(*) as cnt FROM books').get() as any).cnt;
      extDb.close();

      return {
        valid: true, errors, warnings,
        stats: { totalBooks: count },
      };
    } catch (e: any) {
      errors.push(`Failed to open database: ${e.message}`);
      return { valid: false, errors, warnings };
    }
  }

  async prepareScan(
    _sourceId: number,
    config: SourceConfig,
    options?: ScanOptions,
  ): Promise<ImportScanPlan> {
    const c = config as CatalogDbSourceConfig;
    options?.onStage?.('Проверка доступных файлов catalog.db...');
    const extDb = new Database(c.db_path, { readonly: true });
    try {
      const totalItems = this.countImportableRows(extDb, c, options);
      return {
        sourceType: this.type,
        mode: 'bulk',
        // Even an empty catalog scan must run the stale-file cleanup phase.
        isEmpty: false,
        totalItems,
        summary: `Доступно файлов catalog.db: ${totalItems.toLocaleString()}`,
      };
    } finally {
      extDb.close();
    }
  }

  async *scan(
    sourceId: number,
    config: SourceConfig,
    options?: ScanOptions,
    plan?: ImportScanPlan,
  ): AsyncGenerator<ImportedBook> {
    const c = config as CatalogDbSourceConfig;
    const extDb = new Database(c.db_path, { readonly: true });

    const filters = makeScanFilters(options);
    const progressTotal = plan?.sourceType === this.type
      ? plan.totalItems || 0
      : this.countImportableRows(extDb, c, options);
    options?.onProgress?.(0, progressTotal);

    const BATCH = 5000;
    let lastId = 0;
    let processed = 0;

    while (true) {
      if (options?.limit && processed >= options.limit) break;
      const batchLimit = options?.limit ? Math.min(BATCH, options.limit - processed) : BATCH;

      const rows = extDb.prepare(`
        SELECT b.*,
          (SELECT GROUP_CONCAT(a.name, '|||') FROM book_authors ba
           JOIN authors a ON ba.author_id = a.id WHERE ba.book_id = b.id) as _authors,
          (SELECT GROUP_CONCAT(t.name, '|||') FROM book_tags bt
           JOIN tags t ON bt.tag_id = t.id WHERE bt.book_id = b.id) as _tags
        FROM books b
        WHERE b.duplicate_of IS NULL AND b.id > ?
        ORDER BY b.id LIMIT ?
      `).all(lastId, batchLimit) as any[];

      if (rows.length === 0) break;

      for (const row of rows) {
        const format = this.matchesFilters(row, filters);
        if (!format) continue;

        const lang = rowLanguage(row);
        const fileInfo = this.inspectFile(c, row.file_name);
        if (!fileInfo) continue;

        const rawAuthors = cleanBookAuthors(row._authors
          ? row._authors.split('|||').filter(Boolean)
          : (row.file_meta_authors ? [row.file_meta_authors] : []));

        const tags = row._tags
          ? row._tags.split('|||').filter(Boolean)
          : [];

        // Title: prefer the first clean candidate. catalog.db may contain
        // service titles like "database - 123" while metadata has the real title.
        const rawTitle = [
          row.title,
          row.meta_title,
          row.file_meta_title,
          row.file_name ? basename(row.file_name.replace(/\\/g, '/')) : undefined,
        ].map(cleanBookTitle).find(Boolean) || `Book ${row.id}`;

        // Parse compound title — extract embedded author/year
        const rawYear = row.year ? parseInt(row.year, 10) || undefined : undefined;
        const parsed = parseCompoundTitle(rawTitle, rawAuthors, rawYear);
        const title = cleanBookTitle(parsed.title) || rawTitle;
        const authors = cleanBookAuthors(parsed.authors);
        const description = cleanBookDescription(
          row.meta_description || row.description || undefined,
          title,
          authors,
        );

        // ISBN
        const isbn = row.isbn || row.meta_isbn || undefined;

        // Publisher
        const publisher = row.publisher || row.meta_publisher || row.file_publisher || undefined;

        // Virtual path: catalog_db://sourceId/relative_file_name — resolved at read time via config.books_path
        const filePath = `catalog_db://${sourceId}/${fileInfo.relativePath}`;
        const coverFilename = row.cover || row.cover_url || undefined;
        const physicalFileIdentity = makePhysicalFileIdentity('catalog_db', c, fileInfo.relativePath);

        // Get cross-references
        let flibId: number | undefined;
        let libgenId: number | undefined;
        let libgenMd5: string | undefined;
        try {
          const fmatch = extDb.prepare(
            'SELECT flib_id FROM flib_matches WHERE catalog_id = ? LIMIT 1'
          ).get(row.id) as any;
          if (fmatch) flibId = fmatch.flib_id;

          const lmatch = extDb.prepare(
            'SELECT libgen_id, libgen_md5 FROM libgen_matches WHERE catalog_id = ? LIMIT 1'
          ).get(row.id) as any;
          if (lmatch) {
            libgenId = lmatch.libgen_id;
            libgenMd5 = lmatch.libgen_md5;
          }
        } catch { /* tables may not exist */ }

        const book: ImportedBook = {
          title,
          authors,
          year: parsed.year,
          description,
          isbn,
          language: lang || undefined,
          publisher,
          series: row.series || undefined,
          seriesIndex: row.series_vol ? parseInt(row.series_vol, 10) || undefined : undefined,
          pages: row.pages || undefined,
          rating: row.rating ? Math.round(row.rating) : undefined,
          genres: tags, // catalog.db uses tags as genre-like classification
          format,
          filePath,
          fileSize: fileInfo.size,
          md5: row.md5 || row.file_md5 || undefined,
          coverPath: coverFilename,
          sourceMetadata: {
            catalogId: row.id,
            originalFilename: basename(fileInfo.relativePath),
            fileMtime: fileInfo.mtime,
            physicalFileIdentity,
            coverFilename,
            flibId,
            libgenId,
            libgenMd5,
            matchScore: undefined,
            matchMethod: undefined,
            topic: row.topic || undefined,
          },
        };

        processed++;
        const currentTotal = progressTotal || processed;
        options?.onProgress?.(Math.min(processed, currentTotal), currentTotal);

        yield book;
      }

      lastId = rows[rows.length - 1].id;
    }

    extDb.close();
  }

  async getFileContent(config: SourceConfig, filePath: string): Promise<Buffer> {
    const c = config as CatalogDbSourceConfig;
    // Virtual path: catalog_db://sourceId/relative_file_name
    const match = filePath.match(/^catalog_db:\/\/\d+\/(.+)$/);
    if (match) {
      return readFileSync(resolvePathInRoot(c.books_path, match[1]));
    }
    // Backward compat: real path or old catalog://id placeholder
    return readFileSync(filePath);
  }

  async getFileStream(config: SourceConfig, filePath: string): Promise<FileContentStream> {
    const c = config as CatalogDbSourceConfig;
    const match = filePath.match(/^catalog_db:\/\/\d+\/(.+)$/);
    const realPath = match
      ? resolvePathInRoot(c.books_path, match[1])
      : filePath;
    return openLocalFileStream(realPath, match ? c.books_path : undefined);
  }

  async getCover(config: SourceConfig, book: ImportedBook): Promise<Buffer | null> {
    const c = config as CatalogDbSourceConfig;
    if (!c.covers_path) return null;
    const catalogId = book.sourceMetadata?.catalogId;
    if (!catalogId) return null;
    return readCover(c.covers_path, catalogId, book.coverPath);
  }
}
