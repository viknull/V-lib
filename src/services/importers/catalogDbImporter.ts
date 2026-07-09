import type { SourceConfig, CatalogDbSourceConfig } from '@/types/library';
import type { BookImporter, ImportedBook, ValidationResult, ScanOptions } from './types';
import { existsSync, readFileSync } from 'fs';
import { basename, join } from 'path';
import { readCover } from '@/services/catalogDbCoverService';
import Database from 'better-sqlite3';
import { cleanBookAuthors, cleanBookDescription, cleanBookTitle } from './metadataNormalize';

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

  async *scan(sourceId: number, config: SourceConfig, options?: ScanOptions): AsyncGenerator<ImportedBook> {
    const c = config as CatalogDbSourceConfig;
    const extDb = new Database(c.db_path, { readonly: true });

    // Total count
    const total = (extDb.prepare(
      'SELECT COUNT(*) as cnt FROM books WHERE duplicate_of IS NULL'
    ).get() as any).cnt;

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
        const format = (row.file_ext || 'pdf').toLowerCase();
        if (options?.formats && !options.formats.includes(format.toUpperCase())) continue;

        // Language filter
        const lang = (row.language || row.lang_detected || '').toLowerCase();
        if (options?.languages && lang && !options.languages.includes(lang)) continue;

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
        const filePath = row.file_name
          ? `catalog_db://${sourceId}/${row.file_name.replace(/\\/g, '/')}`
          : `catalog_db://${sourceId}/`;
        const coverFilename = row.cover || row.cover_url || undefined;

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
          fileSize: row.file_size || row.size || undefined,
          md5: row.md5 || row.file_md5 || undefined,
          coverPath: coverFilename,
          sourceMetadata: {
            catalogId: row.id,
            originalFilename: row.file_name ? basename(row.file_name.replace(/\\/g, '/')) : undefined,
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
        options?.onProgress?.(processed, total);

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
      return readFileSync(join(c.books_path, match[1]));
    }
    // Backward compat: real path or old catalog://id placeholder
    return readFileSync(filePath);
  }

  async getCover(config: SourceConfig, book: ImportedBook): Promise<Buffer | null> {
    const c = config as CatalogDbSourceConfig;
    if (!c.covers_path) return null;
    const catalogId = book.sourceMetadata?.catalogId;
    if (!catalogId) return null;
    return readCover(c.covers_path, catalogId, book.coverPath);
  }
}
