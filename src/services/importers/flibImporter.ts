import type { SourceConfig, MysqlSourceConfig } from '@/types/library';
import type { BookImporter, ImportedBook, ValidationResult, ScanOptions, FileContentStream } from './types';
import { openLocalFileStream, resolvePathInRoot } from './fileStreaming';
import { readFileSync } from 'fs';
import { runtimeChildPath, runtimeFileExists, runtimeReadFileSync } from '@/libs/runtimeFileAccess';

/**
 * Flib (Flibusta) importer — reads from MariaDB flib database.
 *
 * Tables used:
 * - libbook: BookId, Title, Lang, Year, FileType, Pages, MD5
 * - libavtorname: AvtorId, FirstName, MiddleName, LastName
 * - libavtor: BookId, AvtorId, Pos
 * - libgenre: BookId, GenreId
 * - libgenrelist: GenreId, GenreCode, GenreDesc, GenreMeta
 * - libseq/libseqname: Series info
 * - libbannotations: BookId, Body
 * - librate: BookId, avg
 * - libjoinedbooks: BadId → GoodId (dedup)
 *
 * Requires: mysql2 package
 */
export class FlibImporter implements BookImporter {
  readonly type = 'flib';

  async validate(config: SourceConfig): Promise<ValidationResult> {
    const c = config as MysqlSourceConfig;
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!c.host) errors.push('host is required');
    if (!c.database) errors.push('database is required');
    if (!c.user) errors.push('user is required');
    if (!c.books_path) errors.push('books_path is required');

    if (errors.length > 0) return { valid: false, errors, warnings };

    // Try connecting
    try {
      const mysql = await import('mysql2/promise');
      const conn = await mysql.createConnection({
        host: c.host,
        port: c.port || 3306,
        database: c.database,
        user: c.user,
        password: c.password,
      });

      const [rows] = await conn.execute('SELECT COUNT(*) as cnt FROM libbook') as any;
      const totalBooks = rows[0].cnt;

      await conn.end();

      return {
        valid: true,
        errors,
        warnings,
        stats: { totalBooks },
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
      console.log(`[Flib] ${ts} — ${msg}`);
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

    // Get total count with breakdown
    log('counting books...');
    const [totalAll] = await conn.execute('SELECT COUNT(*) as cnt FROM libbook') as any;
    const [totalDeleted] = await conn.execute('SELECT COUNT(*) as cnt FROM libbook WHERE Deleted = 1') as any;
    const [countRows] = await conn.execute('SELECT COUNT(*) as cnt FROM libbook WHERE Deleted != 1') as any;
    const active = countRows[0].cnt;
    const hasFilters = Boolean(options?.languages?.length || options?.formats?.length);
    const total = options?.limit && !hasFilters ? Math.min(active, options.limit) : active;
    log(`всего в БД: ${totalAll[0].cnt.toLocaleString()}, удалённых: ${totalDeleted[0].cnt.toLocaleString()}, к импорту: ${total.toLocaleString()}`);
    // Publish the total before the first matching row is yielded. Otherwise a
    // restrictive language/format filter leaves the UI in "Подготовка" with
    // neither percent nor ETA for a long time.
    options?.onProgress?.(0, total);

    // Load genre map (small table, load all at once)
    log('loading genre map...');
    const [genreRows] = await conn.execute(
      'SELECT GenreId, GenreCode, GenreDesc, GenreMeta FROM libgenrelist'
    ) as any;
    const genreMap = new Map<number, { code: string; desc: string; meta: string }>();
    for (const g of genreRows) {
      genreMap.set(g.GenreId, { code: g.GenreCode, desc: g.GenreDesc, meta: g.GenreMeta });
    }

    // Load series map (small table, load all at once)
    log('loading series map...');
    const [seriesRows] = await conn.execute('SELECT SeqId, SeqName FROM libseqname') as any;
    const seriesMap = new Map<number, string>();
    for (const s of seriesRows) {
      seriesMap.set(s.SeqId, s.SeqName);
    }

    // Exclude known duplicates
    log('loading joined books (duplicates)...');
    const [joinedRows] = await conn.execute('SELECT BadId FROM libjoinedbooks') as any;
    const badIds = new Set<number>(joinedRows.map((r: any) => r.BadId));
    log(`ready: ${badIds.size} known dups, ${genreMap.size} genres, ${seriesMap.size} series`);

    // Process books in batches — all related data loaded per batch via IN()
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

      // 1. Load batch of books
      const [bookRows] = await conn.execute(
        `SELECT BookId, Title, Title1, Lang, Year, FileType, Pages, MD5
         FROM libbook
         WHERE BookId > ? AND Deleted != 1
         ORDER BY BookId LIMIT ?`,
        [lastId, batchLimit]
      ) as any;

      if (bookRows.length === 0) break;

      // Filter out bad IDs and collect valid book IDs for batch queries
      const validBooks: any[] = [];
      for (const row of bookRows) {
        inspected++;
        options?.onProgress?.(Math.min(inspected, total), total);
        if (badIds.has(row.BookId)) continue;
        const lang = (row.Lang || '').toLowerCase();
        if (options?.languages && lang && !options.languages.includes(lang)) continue;
        const format = (row.FileType || 'fb2').toLowerCase();
        if (options?.formats && !options.formats.includes(format.toUpperCase())) continue;
        validBooks.push(row);
      }

      if (validBooks.length === 0) {
        lastId = bookRows[bookRows.length - 1].BookId;
        continue;
      }

      const bookIds = validBooks.map((r: any) => r.BookId);
      const placeholders = bookIds.map(() => '?').join(',');

      // 2. Batch load authors for all books in this batch
      const authorsMap = new Map<number, string[]>();
      const [authorRows] = await conn.execute(
        `SELECT a.BookId, an.FirstName, an.MiddleName, an.LastName
         FROM libavtor a
         JOIN libavtorname an ON a.AvtorId = an.AvtorId
         WHERE a.BookId IN (${placeholders})
         ORDER BY a.BookId, a.Pos`,
        bookIds
      ) as any;
      for (const a of authorRows) {
        const name = [a.LastName, a.FirstName, a.MiddleName].filter(Boolean).join(' ');
        if (!name) continue;
        let list = authorsMap.get(a.BookId);
        if (!list) { list = []; authorsMap.set(a.BookId, list); }
        list.push(name);
      }

      // 3. Batch load genres for all books
      const genresMap = new Map<number, { genres: string[]; groups: string[] }>();
      const [genreLinks] = await conn.execute(
        `SELECT BookId, GenreId FROM libgenre WHERE BookId IN (${placeholders})`,
        bookIds
      ) as any;
      for (const gl of genreLinks) {
        const g = genreMap.get(gl.GenreId);
        if (!g) continue;
        let entry = genresMap.get(gl.BookId);
        if (!entry) { entry = { genres: [], groups: [] }; genresMap.set(gl.BookId, entry); }
        entry.genres.push(g.desc);
        if (g.meta) entry.groups.push(g.meta);
      }

      // 4. Batch load series
      const seqMap = new Map<number, { name: string; index?: number }>();
      const [seqRows] = await conn.execute(
        `SELECT BookId, SeqId, SeqNumb FROM libseq WHERE BookId IN (${placeholders})`,
        bookIds
      ) as any;
      for (const s of seqRows) {
        if (seqMap.has(s.BookId)) continue; // take first series only
        const name = seriesMap.get(s.SeqId);
        if (name) seqMap.set(s.BookId, { name, index: s.SeqNumb || undefined });
      }

      // 5. Batch load annotations
      const annMap = new Map<number, string>();
      try {
        const [annRows] = await conn.execute(
          `SELECT BookId, Body FROM libbannotations WHERE BookId IN (${placeholders})`,
          bookIds
        ) as any;
        for (const a of annRows) {
          if (a.Body) {
            annMap.set(a.BookId, a.Body.replace(/<[^>]+>/g, '').trim());
          }
        }
      } catch { /* annotations table may not exist */ }

      // 6. Batch load ratings
      const rateMap = new Map<number, { avg: number; count: number }>();
      try {
        const [rateRows] = await conn.execute(
          `SELECT BookId, AVG(Rate) as avg_rate, COUNT(*) as cnt
           FROM librate WHERE BookId IN (${placeholders})
           GROUP BY BookId`,
          bookIds
        ) as any;
        for (const r of rateRows) {
          if (r.avg_rate) {
            rateMap.set(r.BookId, {
              avg: Math.round(r.avg_rate),
              count: r.cnt,
            });
          }
        }
      } catch { /* ratings table may not exist */ }

      const queryMs = Date.now() - batchT0;
      const pct = total > 0 ? ` (${Math.round((processed + validBooks.length) / total * 100)}%)` : '';
      log(
        `batch #${batchNum}: ${validBooks.length} books loaded from MySQL in ${queryMs}ms, ` +
        `ids ${bookIds[0]}..${bookIds[bookIds.length - 1]}, ` +
        `${(processed + validBooks.length).toLocaleString()}/${total.toLocaleString()}${pct}`
      );

      // 7. Yield books with all data assembled
      for (const row of validBooks) {
        const lang = (row.Lang || '').toLowerCase();
        const format = (row.FileType || 'fb2').toLowerCase();
        const title = row.Title || row.Title1 || `Book ${row.BookId}`;
        const filePath = `flib://${sourceId}/${row.BookId}.${format}`;

        const authors = authorsMap.get(row.BookId) || [];
        const genreData = genresMap.get(row.BookId);
        const seq = seqMap.get(row.BookId);
        const description = annMap.get(row.BookId);
        const rate = rateMap.get(row.BookId);

        const book: ImportedBook = {
          title,
          authors,
          year: row.Year || undefined,
          description,
          language: lang || undefined,
          series: seq?.name,
          seriesIndex: seq?.index,
          pages: row.Pages || undefined,
          rating: rate?.avg,
          ratingCount: rate?.count,
          genres: genreData?.genres,
          genreGroups: genreData ? [...new Set(genreData.groups)] : undefined,
          format,
          filePath,
          md5: row.MD5 || undefined,
          sourceMetadata: {
            flibId: row.BookId,
            avgRate: rate ? rate.avg / 2 : undefined,
            rateCount: rate?.count,
            hasAnnotation: !!description,
          },
        };

        processed++;

        yield book;
      }

      lastId = bookRows[bookRows.length - 1].BookId;
    }

    log('closing MySQL connection...');
    await conn.end();
    log(`done — ${processed.toLocaleString()} books yielded`);
  }

  async getFileContent(config: SourceConfig, filePath: string): Promise<Buffer> {
    const c = config as MysqlSourceConfig;
    // Virtual path: flib://sourceId/BookId.format
    const match = filePath.match(/^flib:\/\/\d+\/(.+)$/);
    if (match) {
      return readFileSync(resolvePathInRoot(c.books_path, match[1]));
    }
    // Backward compat: real path stored before virtual paths were introduced
    return readFileSync(filePath);
  }

  async getFileStream(config: SourceConfig, filePath: string): Promise<FileContentStream> {
    const c = config as MysqlSourceConfig;
    const match = filePath.match(/^flib:\/\/\d+\/(.+)$/);
    const realPath = match
      ? resolvePathInRoot(c.books_path, match[1])
      : filePath;
    return openLocalFileStream(realPath, match ? c.books_path : undefined);
  }

  async getCover(config: SourceConfig, book: ImportedBook): Promise<Buffer | null> {
    const c = config as MysqlSourceConfig;
    if (!c.covers_path) return null;

    const flibId = book.sourceMetadata?.flibId;
    if (!flibId) return null;

    for (const ext of ['jpg', 'jpeg', 'png']) {
      const coverPath = runtimeChildPath(c.covers_path, `${flibId}.${ext}`);
      if (runtimeFileExists(coverPath)) {
        return runtimeReadFileSync(coverPath);
      }
    }

    return null;
  }
}
