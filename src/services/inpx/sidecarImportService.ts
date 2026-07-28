import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import type { InpxSourceConfig, Source } from '@/types/library';
import { normalizeBookRating } from '@/services/metadata/metadataNormalizer';
import { normalizeReviewText } from '@/utils/reviewText';
import { discoverInpxSidecars } from './sidecarDiscovery';

const execFileAsync = promisify(execFile);
const SIDECAR_PIPELINE_VERSION = 3;
const REVIEW_PIPELINE_VERSION = 4;
const MAX_ARCHIVE_STDOUT = 768 * 1024 * 1024;

interface ExternalFileRef {
  folder: string;
  file: string;
}

interface ExactRecord {
  id: number;
  bookId: number;
}

interface AggregateRating extends ExternalFileRef {
  count: number;
  sum: number;
}

interface ReviewRecord {
  name?: string;
  text?: string;
  time?: string;
  rating?: unknown;
  rate?: unknown;
  score?: unknown;
}

interface CompilationRecord extends ExternalFileRef {
  covered?: boolean;
  compilation?: Array<ExternalFileRef & { part?: number }>;
}

function pipelineVersion(kind: string): number {
  return kind === 'reviews' ? REVIEW_PIPELINE_VERSION : SIDECAR_PIPELINE_VERSION;
}

function reviewRating(record: ReviewRecord): number | null {
  for (const raw of [record.rating, record.rate, record.score]) {
    const value = typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim()
        ? Number(raw)
        : Number.NaN;
    const normalized = normalizeBookRating(value);
    if (normalized != null) return normalized;
  }
  return null;
}

export interface InpxSidecarImportResult {
  changedShards: number;
  ratings: number;
  reviews: number;
  compilations: number;
  authorProfiles: number;
  authorAssets: number;
  warnings: string[];
}

export interface InpxSidecarImportOptions {
  onStage?: (message: string) => void;
  log?: (message: string) => void;
  shouldCancel?: () => boolean;
}

function archiveFolder(value: string): string {
  return basename(value.trim()).replace(/\.(?:7z|zip)$/i, '');
}

function splitBookFile(value: string): { filename: string; extension: string } {
  const name = basename(value.trim());
  const extension = extname(name).slice(1).toLowerCase() || 'fb2';
  return { filename: name.slice(0, -(extension.length + 1)) || name, extension };
}

function md5AuthorName(name: string): string {
  return createHash('md5').update(name.trim().toLowerCase()).digest('hex');
}

async function get7za(): Promise<string> {
  return (await import('7zip-bin')).path7za;
}

async function readArchiveEntry(archive: string, entry: string): Promise<string> {
  const { stdout } = await execFileAsync(await get7za(), ['e', '-so', archive, entry], {
    encoding: 'buffer',
    maxBuffer: MAX_ARCHIVE_STDOUT,
  });
  return Buffer.from(stdout).toString('utf8');
}

async function archiveEntries(archive: string): Promise<string[]> {
  const { stdout } = await execFileAsync(await get7za(), ['l', '-slt', archive], {
    maxBuffer: 128 * 1024 * 1024,
  });
  return [...stdout.matchAll(/^Path = (.+)$/gm)]
    .map((match) => match[1].trim())
    .filter((value) => value && value !== archive && !value.endsWith('/') && !value.endsWith('\\'));
}

function exactRecordResolver(db: Database.Database, sourceId: number) {
  const statement = db.prepare(`
    SELECT id, book_id AS bookId
    FROM book_source_inpx_records
    WHERE source_id = ? AND folder = ? AND filename = ? AND extension = ?
    LIMIT 1
  `);
  return (ref: ExternalFileRef): ExactRecord | undefined => {
    const folder = archiveFolder(ref.folder);
    const { filename, extension } = splitBookFile(ref.file);
    return statement.get(sourceId, folder, filename, extension) as ExactRecord | undefined;
  };
}

async function shardFingerprint(path: string): Promise<{ size: number; mtime: number }> {
  const value = await stat(path);
  return { size: value.size, mtime: Math.round(value.mtimeMs) };
}

async function shardIsCurrent(
  db: Database.Database,
  sourceId: number,
  kind: string,
  key: string,
  path: string,
): Promise<boolean> {
  const fingerprint = await shardFingerprint(path);
  const row = db.prepare(`
    SELECT 1 FROM inpx_sidecar_shards
    WHERE source_id = ? AND kind = ? AND shard_key = ?
      AND file_path = ? AND file_size = ? AND file_mtime = ? AND pipeline_version = ?
  `).get(sourceId, kind, key, path, fingerprint.size, fingerprint.mtime, pipelineVersion(kind));
  return row != null;
}

async function markShard(
  db: Database.Database,
  sourceId: number,
  kind: string,
  key: string,
  path: string,
  count: number,
): Promise<void> {
  const fingerprint = await shardFingerprint(path);
  db.prepare(`
    INSERT INTO inpx_sidecar_shards (
      source_id, kind, shard_key, file_path, file_size, file_mtime,
      pipeline_version, record_count, imported_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, unixepoch())
    ON CONFLICT(source_id, kind, shard_key) DO UPDATE SET
      file_path = excluded.file_path,
      file_size = excluded.file_size,
      file_mtime = excluded.file_mtime,
      pipeline_version = excluded.pipeline_version,
      record_count = excluded.record_count,
      imported_at = excluded.imported_at
  `).run(sourceId, kind, key, path, fingerprint.size, fingerprint.mtime, pipelineVersion(kind), count);
}

async function importAggregateRatings(
  db: Database.Database,
  sourceId: number,
  reviewsPath: string,
  resolveRecord: (ref: ExternalFileRef) => ExactRecord | undefined,
): Promise<number | null> {
  const archive = join(reviewsPath, 'additional.zip');
  try { await stat(archive); } catch { return null; }
  const shardKey = 'additional.zip';
  if (await shardIsCurrent(db, sourceId, 'ratings', shardKey, archive)) return null;

  const records = JSON.parse(await readArchiveEntry(archive, 'books.json')) as AggregateRating[];
  let imported = 0;
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_ber_source_book
      ON book_external_ratings(source_id, book_id, rating_count DESC, filename)
  `);
  const insert = db.prepare(`
    INSERT INTO book_external_ratings (
      source_id, book_id, record_id, folder, filename, rating_sum, rating_count, rating
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source_id, folder, filename) DO UPDATE SET
      book_id = excluded.book_id,
      record_id = excluded.record_id,
      rating_sum = excluded.rating_sum,
      rating_count = excluded.rating_count,
      rating = excluded.rating
  `);

  db.transaction(() => {
    db.prepare(`DELETE FROM book_external_ratings WHERE source_id = ?`).run(sourceId);
    for (const record of records) {
      if (!Number.isFinite(record.count) || record.count <= 0 || !Number.isFinite(record.sum)) continue;
      const rating = normalizeBookRating(record.sum / record.count);
      if (rating == null) continue;
      const exact = resolveRecord(record);
      insert.run(
        sourceId, exact?.bookId ?? null, exact?.id ?? null,
        archiveFolder(record.folder), basename(record.file), record.sum, record.count, rating,
      );
      imported++;
    }
    // Materialize the single winning aggregate once. The previous correlated
    // CTE caused SQLite to revisit a 300k-row window for many target books and
    // could spend minutes at 100% CPU. UPDATE FROM performs one indexed join.
    db.exec(`
      DROP TABLE IF EXISTS temp.inpx_best_external_ratings;
      CREATE TEMP TABLE inpx_best_external_ratings (
        book_id INTEGER PRIMARY KEY,
        rating REAL NOT NULL,
        rating_count INTEGER NOT NULL
      ) WITHOUT ROWID;
      INSERT INTO inpx_best_external_ratings (book_id, rating, rating_count)
      SELECT book_id, rating, rating_count
      FROM (
        SELECT book_id, rating, rating_count,
               ROW_NUMBER() OVER (
                 PARTITION BY book_id ORDER BY rating_count DESC, filename
               ) AS rank
        FROM book_external_ratings
        WHERE source_id = ${Number(sourceId)} AND book_id IS NOT NULL
      )
      WHERE rank = 1;
      UPDATE books
      SET rating = best.rating,
          rating_count = best.rating_count,
          rating_source_id = ${Number(sourceId)},
          rating_origin = 'inpx-additional',
          rating_source_key = NULL,
          updated_at = unixepoch()
      FROM inpx_best_external_ratings AS best
      WHERE books.id = best.book_id
        AND books.rating_is_manual = 0
        AND (books.rating_source_id IS NULL OR books.rating_source_id = ${Number(sourceId)})
        AND (books.rating_origin IS NULL OR books.rating_origin IN (
          'import', 'inpx', 'inpx-legacy', 'inpx-additional'
        ));
      DROP TABLE temp.inpx_best_external_ratings;
    `);
  })();
  await markShard(db, sourceId, 'ratings', shardKey, archive, imported);
  return imported;
}

async function importCompilations(
  db: Database.Database,
  sourceId: number,
  archive: string,
  resolveRecord: (ref: ExternalFileRef) => ExactRecord | undefined,
): Promise<number | null> {
  const shardKey = basename(archive);
  if (await shardIsCurrent(db, sourceId, 'compilations', shardKey, archive)) return null;
  const itemColumns = db.prepare(`PRAGMA table_info(inpx_compilation_items)`).all() as Array<{ name: string }>;
  if (!itemColumns.some((column) => column.name === 'part')) {
    db.exec(`ALTER TABLE inpx_compilation_items ADD COLUMN part INTEGER`);
  }
  const records = JSON.parse(await readArchiveEntry(archive, 'compilations.json')) as CompilationRecord[];
  const insertCompilation = db.prepare(`
    INSERT INTO inpx_compilations (
      source_id, output_book_id, output_record_id, folder, filename, covered
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertItem = db.prepare(`
    INSERT INTO inpx_compilation_items (
      compilation_id, position, part, book_id, record_id, folder, filename
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  db.transaction(() => {
    db.prepare(`DELETE FROM inpx_compilations WHERE source_id = ?`).run(sourceId);
    for (const record of records) {
      const output = resolveRecord(record);
      const result = insertCompilation.run(
        sourceId, output?.bookId ?? null, output?.id ?? null,
        archiveFolder(record.folder), basename(record.file), record.covered ? 1 : 0,
      );
      const compilationId = Number(result.lastInsertRowid);
      for (let index = 0; index < (record.compilation?.length ?? 0); index++) {
        const item = record.compilation![index];
        const exact = resolveRecord(item);
        insertItem.run(
          compilationId, index, item.part ?? null, exact?.bookId ?? null, exact?.id ?? null,
          archiveFolder(item.folder), basename(item.file),
        );
      }
    }
  })();
  await markShard(db, sourceId, 'compilations', shardKey, archive, records.length);
  return records.length;
}

async function importReviewArchive(
  db: Database.Database,
  sourceId: number,
  archive: string,
  resolveRecord: (ref: ExternalFileRef) => ExactRecord | undefined,
): Promise<number | null> {
  const shardKey = basename(archive);
  if (await shardIsCurrent(db, sourceId, 'reviews', shardKey, archive)) return null;
  const temp = join(tmpdir(), `book-lib-reviews-${sourceId}-${Date.now()}`);
  await mkdir(temp, { recursive: true });
  let imported = 0;
  try {
    await execFileAsync(await get7za(), ['e', '-bd', '-y', archive, `-o${temp}`], {
      maxBuffer: 128 * 1024 * 1024,
    });
    const files = await readdir(temp, { withFileTypes: true });
    const pending: Array<{
      entryName: string;
      ref: ExternalFileRef;
      reviews: ReviewRecord[];
    }> = [];
    for (const file of files) {
      if (!file.isFile()) continue;
      const separator = file.name.indexOf('#');
      if (separator < 1) continue;
      try {
        pending.push({
          entryName: file.name,
          ref: { folder: file.name.slice(0, separator), file: file.name.slice(separator + 1) },
          reviews: JSON.parse(readFileSync(join(temp, file.name), 'utf8')) as ReviewRecord[],
        });
      } catch { /* a malformed review entry must not discard the shard */ }
    }
    const insert = db.prepare(`
      INSERT INTO book_reviews (
        source_id, book_id, record_id, shard_key, entry_name,
        reviewer, review_text, reviewed_at, rating, position
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    db.transaction(() => {
      db.prepare(`DELETE FROM book_reviews WHERE source_id = ? AND shard_key = ?`).run(sourceId, shardKey);
      for (const entry of pending) {
        const exact = resolveRecord(entry.ref);
        if (!exact) continue;
        for (let position = 0; position < entry.reviews.length; position++) {
          const review = entry.reviews[position];
          const text = normalizeReviewText(review.text);
          if (!text) continue;
          insert.run(
            sourceId, exact.bookId, exact.id, shardKey, entry.entryName,
            review.name?.trim() || null, text, review.time?.trim() || null,
            reviewRating(review), position,
          );
          imported++;
        }
      }
    })();
    await markShard(db, sourceId, 'reviews', shardKey, archive, imported);
    return imported;
  } finally {
    await rm(temp, { recursive: true, force: true }).catch(() => undefined);
  }
}

function loadAuthorIds(db: Database.Database): Map<string, number> {
  const result = new Map<string, number>();
  for (const row of db.prepare(`SELECT id, name FROM enum_authors`).iterate() as Iterable<{ id: number; name: string }>) {
    result.set(md5AuthorName(row.name), row.id);
  }
  return result;
}

async function importAuthorArchive(
  db: Database.Database,
  sourceId: number,
  archive: string,
  authorIds: ReadonlyMap<string, number>,
): Promise<number | null> {
  const shardKey = basename(archive);
  if (await shardIsCurrent(db, sourceId, 'authors', shardKey, archive)) return null;
  const temp = join(tmpdir(), `book-lib-authors-${sourceId}-${Date.now()}`);
  await mkdir(temp, { recursive: true });
  let imported = 0;
  try {
    await execFileAsync(await get7za(), ['e', '-bd', '-y', archive, `-o${temp}`], {
      maxBuffer: 128 * 1024 * 1024,
    });
    const files = await readdir(temp, { withFileTypes: true });
    const profiles: Array<{ hash: string; html: string }> = [];
    for (const file of files) {
      if (!file.isFile() || !/^[a-f\d]{32}$/i.test(file.name)) continue;
      const html = readFileSync(join(temp, file.name), 'utf8').trim();
      if (html) profiles.push({ hash: file.name.toLowerCase(), html });
    }
    const insert = db.prepare(`
      INSERT INTO inpx_author_profiles (
        source_id, external_hash, author_id, biography_html, shard_key
      ) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(source_id, external_hash) DO UPDATE SET
        author_id = excluded.author_id,
        biography_html = excluded.biography_html,
        shard_key = excluded.shard_key
    `);
    db.transaction(() => {
      db.prepare(`DELETE FROM inpx_author_profiles WHERE source_id = ? AND shard_key = ?`).run(sourceId, shardKey);
      for (const profile of profiles) {
        insert.run(sourceId, profile.hash, authorIds.get(profile.hash) ?? null, profile.html, shardKey);
        imported++;
      }
    })();
    await markShard(db, sourceId, 'authors', shardKey, archive, imported);
    return imported;
  } finally {
    await rm(temp, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function importAuthorPictureIndex(
  db: Database.Database,
  sourceId: number,
  archive: string,
  authorIds: ReadonlyMap<string, number>,
): Promise<number | null> {
  const shardKey = basename(archive);
  if (await shardIsCurrent(db, sourceId, 'author-pictures', shardKey, archive)) return null;
  const entries = await archiveEntries(archive);
  const insert = db.prepare(`
    INSERT INTO inpx_author_assets (
      source_id, external_hash, author_id, archive_path, entry_name, shard_key
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);
  let imported = 0;
  db.transaction(() => {
    db.prepare(`DELETE FROM inpx_author_assets WHERE source_id = ? AND shard_key = ?`).run(sourceId, shardKey);
    for (const entry of entries) {
      const segments = entry.replace(/\\/g, '/').split('/').filter(Boolean);
      // Real picture archives use authorHash/imageHash.ext. Flat hash-named
      // entries are retained as a compatibility fallback for other mirrors.
      const hash = (
        [...segments.slice(0, -1)].reverse().find((value) => /^[a-f\d]{32}$/i.test(value))
        ?? basename(entry).replace(/\.[^.]+$/, '')
      ).toLowerCase();
      if (!/^[a-f\d]{32}$/i.test(hash)) continue;
      insert.run(sourceId, hash, authorIds.get(hash) ?? null, archive, entry, shardKey);
      imported++;
    }
  })();
  await markShard(db, sourceId, 'author-pictures', shardKey, archive, imported);
  return imported;
}

async function sevenZipFiles(directory: string): Promise<string[]> {
  const candidates = (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.(?:7z|zip)$/i.test(entry.name))
    .map((entry) => join(directory, entry.name))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const result: string[] = [];
  for (const path of candidates) {
    try {
      // Flibusta mirrors may contain zero-byte placeholders for shards that
      // do not exist. Treat them exactly like an absent optional file.
      if ((await stat(path)).size > 0) result.push(path);
    } catch { /* optional shard disappeared during discovery */ }
  }
  return result;
}

export async function importInpxSidecars(
  db: Database.Database,
  source: Source,
  options: InpxSidecarImportOptions = {},
): Promise<InpxSidecarImportResult> {
  const config = source.config as InpxSourceConfig;
  const paths = discoverInpxSidecars(config);
  const result: InpxSidecarImportResult = {
    changedShards: 0,
    ratings: 0,
    reviews: 0,
    compilations: 0,
    authorProfiles: 0,
    authorAssets: 0,
    warnings: [],
  };
  const resolveRecord = exactRecordResolver(db, source.id);
  const process = async (label: string, task: () => Promise<number | null>, field: keyof Pick<
    InpxSidecarImportResult,
    'ratings' | 'reviews' | 'compilations' | 'authorProfiles' | 'authorAssets'
  >) => {
    if (options.shouldCancel?.()) throw new Error('Import cancelled');
    options.onStage?.(label);
    try {
      const count = await task();
      if (count != null) {
        result.changedShards++;
        result[field] += count;
      }
    } catch (error) {
      if (options.shouldCancel?.()) throw error;
      const warning = `${label}: ${error instanceof Error ? error.message : String(error)}`;
      result.warnings.push(warning);
      options.log?.(`WARNING: ${warning}`);
    }
  };

  if (paths.reviews) {
    await process('Импорт агрегированных рейтингов...', () => importAggregateRatings(
      db, source.id, paths.reviews!, resolveRecord,
    ), 'ratings');
    if (config.import_reviews !== false) {
      for (const archive of (await sevenZipFiles(paths.reviews)).filter((path) => basename(path) !== 'additional.zip')) {
        await process(`Импорт отзывов: ${basename(archive)}...`, () => importReviewArchive(
          db, source.id, archive, resolveRecord,
        ), 'reviews');
      }
    }
  }
  if (paths.compilations) {
    await process('Импорт состава сборников...', () => importCompilations(
      db, source.id, paths.compilations!, resolveRecord,
    ), 'compilations');
  }
  if (paths.authors) {
    const authorArchives = await sevenZipFiles(paths.authors);
    const pictureArchives = paths.authorPictures && config.import_author_pictures !== false
      ? await sevenZipFiles(paths.authorPictures)
      : [];
    if (authorArchives.length > 0 || pictureArchives.length > 0) {
      const authorIds = loadAuthorIds(db);
      for (const archive of authorArchives) {
        await process(`Импорт авторов: ${basename(archive)}...`, () => importAuthorArchive(
          db, source.id, archive, authorIds,
        ), 'authorProfiles');
      }
      for (const archive of pictureArchives) {
        await process(`Индекс изображений авторов: ${basename(archive)}...`, () => importAuthorPictureIndex(
          db, source.id, archive, authorIds,
        ), 'authorAssets');
      }
    }
  }

  return result;
}
