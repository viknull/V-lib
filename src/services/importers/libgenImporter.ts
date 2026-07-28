import type { SourceConfig, MysqlSourceConfig } from '@/types/library';
import type { BookImporter, ImportedBook, ValidationResult, ScanOptions, FileContentStream } from './types';
import { openLocalFileStream, resolvePathInRoot } from './fileStreaming';
import { readFileSync } from 'fs';
import { runtimeChildPath, runtimeFileExists, runtimeReadFileSync } from '@/libs/runtimeFileAccess';

/**
 * Library Genesis importer — reads from MariaDB libgen database.
 *
 * Tables used:
 * - updated: ID, Title, Author, Year, Publisher, Language, Extension, MD5, Pages, etc.
 * - description: md5, descr, toc
 * - topics: topic_id, topic_descr, lang
 *
 * Requires: mysql2 package
 */
export class LibgenImporter implements BookImporter {
  readonly type = 'libgen';

  async validate(config: SourceConfig): Promise<ValidationResult> {
    const c = config as MysqlSourceConfig;
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!c.host) errors.push('host is required');
    if (!c.database) errors.push('database is required');
    if (!c.user) errors.push('user is required');
    if (!c.books_path) errors.push('books_path is required');

    if (errors.length > 0) return { valid: false, errors, warnings };

    try {
      const mysql = await import('mysql2/promise');
      const conn = await mysql.createConnection({
        host: c.host,
        port: c.port || 3306,
        database: c.database,
        user: c.user,
        password: c.password,
      });

      const [rows] = await conn.execute('SELECT COUNT(*) as cnt FROM updated') as any;
      await conn.end();

      return {
        valid: true, errors, warnings,
        stats: { totalBooks: rows[0].cnt },
      };
    } catch (e: any) {
      errors.push(`Database connection failed: ${e.message}`);
      return { valid: false, errors, warnings };
    }
  }

  async *scan(sourceId: number, config: SourceConfig, options?: ScanOptions): AsyncGenerator<ImportedBook> {
    const c = config as MysqlSourceConfig;
    const mysql = await import('mysql2/promise');

    const t0 = Date.now();
    const log = (msg: string) => {
      const s = Math.floor((Date.now() - t0) / 1000);
      const ts = s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
      console.log(`[LibGen] ${ts} — ${msg}`);
    };

    log(`connecting to ${c.host}:${c.port || 3306}/${c.database}...`);
    const conn = await mysql.createConnection({
      host: c.host,
      port: c.port || 3306,
      database: c.database,
      user: c.user,
      password: c.password,
    });
    log('connected');

    // Load topics map
    log('loading topics map...');
    const [topicRows] = await conn.execute(
      "SELECT topic_id, topic_descr FROM topics WHERE lang = 'ru'"
    ) as any;
    const topicMap = new Map<number, string>();
    for (const t of topicRows) {
      topicMap.set(t.topic_id, t.topic_descr);
    }
    log(`topics loaded: ${topicMap.size}`);

    // Count
    log('counting books...');
    const [countRows] = await conn.execute('SELECT COUNT(*) as cnt FROM updated') as any;
    const hasFilters = Boolean(options?.languages?.length || options?.formats?.length);
    const total = options?.limit && !hasFilters
      ? Math.min(countRows[0].cnt, options.limit)
      : countRows[0].cnt;
    log(`всего в БД: ${countRows[0].cnt.toLocaleString()}, к импорту: ${total.toLocaleString()}`);
    options?.onProgress?.(0, total);

    const BATCH = 5000;
    let lastId = 0;
    let processed = 0;
    let inspected = 0;
    let batchNum = 0;

    log('starting batch scan...');
    while (true) {
      if (options?.limit && processed >= options.limit) break;
      const batchLimit = options?.limit ? Math.min(BATCH, options.limit - processed) : BATCH;
      batchNum++;
      const batchT0 = Date.now();

      // JOIN descriptions directly — avoids slow separate IN(...5000) query
      // Use query() not execute() — avoids prepared statement overhead
      const [bookRows] = await conn.query(
        `SELECT u.ID, u.Title, u.VolumeInfo, u.Series, u.Author, u.Year, u.Publisher,
                u.Pages, u.PagesInFile, u.Language, u.Extension, u.MD5, u.Coverurl,
                u.Topic, u.Tags, u.Identifier, u.IdentifierWODash, u.Filesize,
                u.DPI, u.Color, u.Searchable,
                d.descr AS _descr
         FROM updated u
         LEFT JOIN description d ON d.md5 = u.MD5
         WHERE u.ID > ?
         ORDER BY u.ID LIMIT ?`,
        [lastId, batchLimit]
      ) as any;

      if (bookRows.length === 0) break;

      for (const row of bookRows) {
        inspected++;
        options?.onProgress?.(Math.min(inspected, total), total);
        // Language filter
        const language = (row.Language || '').toLowerCase();
        if (options?.languages && language) {
          const langCode = mapLibgenLanguage(language);
          if (!options.languages.includes(langCode)) continue;
        }

        // Format filter
        const format = (row.Extension || 'pdf').toLowerCase();
        if (options?.formats && !options.formats.includes(format.toUpperCase())) continue;

        // Parse authors
        const authors = (row.Author || '')
          .split(/[;,]/)
          .map((a: string) => a.trim())
          .filter(Boolean);

        // Parse ISBN
        let isbn: string | undefined;
        if (row.IdentifierWODash) {
          const isbns = row.IdentifierWODash.split(',').map((s: string) => s.trim());
          isbn = isbns.find((s: string) => /^\d{10,13}$/.test(s));
        }

        // Get topic/genres
        const genres: string[] = [];
        const genreGroups: string[] = [];
        if (row.Topic) {
          const topicIds = String(row.Topic).split(/[,;]/).map(Number).filter(Boolean);
          for (const tid of topicIds) {
            const topicName = topicMap.get(tid);
            if (topicName) {
              genres.push(topicName);
              const group = topicName.split('\\')[0];
              if (group) genreGroups.push(group);
            }
          }
        }

        // Tags
        const tags = row.Tags
          ? row.Tags.split(';').map((t: string) => t.trim()).filter(Boolean)
          : [];

        // Description (from JOIN)
        const description = row._descr
          ? row._descr.replace(/<[^>]+>/g, '').trim()
          : undefined;

        // Pages
        const pages = row.PagesInFile || (row.Pages ? parseInt(row.Pages, 10) : undefined);

        const filePath = `libgen://${sourceId}/${row.MD5}.${format}`;

        const book: ImportedBook = {
          title: row.Title || `LibGen ${row.ID}`,
          authors,
          year: row.Year ? parseInt(row.Year, 10) || undefined : undefined,
          description,
          isbn,
          language: mapLibgenLanguage(language),
          publisher: row.Publisher || undefined,
          series: row.Series || undefined,
          pages: isNaN(pages as number) ? undefined : pages,
          genres,
          genreGroups: [...new Set(genreGroups)],
          keywords: tags,
          format,
          filePath,
          fileSize: row.Filesize || undefined,
          md5: row.MD5 || undefined,
          coverPath: row.Coverurl || undefined,
          sourceMetadata: {
            libgenId: row.ID,
            libgenMd5: row.MD5,
            topicId: row.Topic ? parseInt(row.Topic, 10) || null : null,
            dpi: row.DPI || null,
            color: row.Color === '1',
            searchable: row.Searchable === '1',
            volumeInfo: row.VolumeInfo || undefined,
          },
        };

        processed++;

        yield book;
      }

      const queryMs = Date.now() - batchT0;
      const pct = total > 0 ? ` (${Math.round(processed / total * 100)}%)` : '';
      log(
        `batch #${batchNum}: ${processed.toLocaleString()}/${total.toLocaleString()}${pct} yielded, ${queryMs}ms`
      );

      lastId = bookRows[bookRows.length - 1].ID;
    }

    log('closing MySQL connection...');
    await conn.end();
    log(`done — ${processed.toLocaleString()} books yielded`);
  }

  async getFileContent(config: SourceConfig, filePath: string): Promise<Buffer> {
    const c = config as MysqlSourceConfig;
    // Virtual path: libgen://sourceId/MD5.format
    const match = filePath.match(/^libgen:\/\/\d+\/(.+)$/);
    if (match) {
      return readFileSync(resolvePathInRoot(c.books_path, match[1]));
    }
    // Backward compat: real path stored before virtual paths were introduced
    return readFileSync(filePath);
  }

  async getFileStream(config: SourceConfig, filePath: string): Promise<FileContentStream> {
    const c = config as MysqlSourceConfig;
    const match = filePath.match(/^libgen:\/\/\d+\/(.+)$/);
    const realPath = match
      ? resolvePathInRoot(c.books_path, match[1])
      : filePath;
    return openLocalFileStream(realPath, match ? c.books_path : undefined);
  }

  async getCover(config: SourceConfig, book: ImportedBook): Promise<Buffer | null> {
    const c = config as MysqlSourceConfig;
    if (!c.covers_path) return null;

    const md5 = book.md5 || book.sourceMetadata?.libgenMd5;
    if (!md5) return null;

    for (const ext of ['jpg', 'jpeg', 'png']) {
      const coverPath = runtimeChildPath(c.covers_path, `${md5}.${ext}`);
      if (runtimeFileExists(coverPath)) {
        return runtimeReadFileSync(coverPath);
      }
    }

    return null;
  }
}

/** Map LibGen full language name to ISO code */
function mapLibgenLanguage(lang: string): string {
  const map: Record<string, string> = {
    'russian': 'ru', 'english': 'en', 'german': 'de', 'french': 'fr',
    'spanish': 'es', 'italian': 'it', 'portuguese': 'pt', 'dutch': 'nl',
    'chinese': 'zh', 'japanese': 'ja', 'korean': 'ko', 'arabic': 'ar',
    'turkish': 'tr', 'polish': 'pl', 'czech': 'cs', 'ukrainian': 'uk',
    'hungarian': 'hu', 'romanian': 'ro', 'swedish': 'sv', 'danish': 'da',
    'norwegian': 'no', 'finnish': 'fi', 'greek': 'el', 'hebrew': 'he',
    'persian': 'fa', 'hindi': 'hi', 'bengali': 'bn', 'thai': 'th',
    'vietnamese': 'vi', 'indonesian': 'id', 'malay': 'ms',
    'serbian': 'sr', 'croatian': 'hr', 'bulgarian': 'bg', 'slovak': 'sk',
    'slovenian': 'sl', 'latvian': 'lv', 'lithuanian': 'lt', 'estonian': 'et',
    'catalan': 'ca', 'galician': 'gl', 'basque': 'eu', 'welsh': 'cy',
  };
  const lower = lang.toLowerCase().trim();
  return map[lower] || lower.slice(0, 2) || 'und';
}
