import { getDb } from '@/libs/database';
import { bookService, invalidateFiltersCache } from '@/services/bookService';
import { bookFileService } from '@/services/bookFileService';
import { metadataService } from '@/services/metadataService';
import { cleanBookTitle, normalizeBookMetadata } from '@/services/metadata/metadataNormalizer';
import { scanJobService } from '@/services/scanJobService';
import { sourceService } from '@/services/sourceService';
import { hashFile, getDataDir } from '@/utils/fileUtils';
import { readdirSync, statSync, existsSync } from 'fs';
import { basename, join, relative, resolve, sep } from 'path';
import { writeFile, mkdir } from 'fs/promises';
import type { ExtractOptions } from '@/services/extractors/BaseExtractor';

const BOOK_EXTENSIONS = new Set(['epub', 'fb2', 'fbz', 'pdf', 'mobi', 'azw', 'azw3', 'cbz', 'txt', 'md', 'djvu']);

const FORMAT_MAP: Record<string, string> = {
  epub: 'EPUB', fb2: 'FB2', fbz: 'FBZ', pdf: 'PDF',
  mobi: 'MOBI', azw: 'AZW', azw3: 'AZW3', cbz: 'CBZ',
  txt: 'TXT', md: 'MD', djvu: 'DJVU',
};

const MIME_MAP: Record<string, string> = {
  epub: 'application/epub+zip',
  fb2: 'application/fb2',
  fbz: 'application/fb2',
  pdf: 'application/pdf',
  djvu: 'image/vnd.djvu',
};

const EXTRACTABLE_EXTENSIONS = new Set(Object.keys(MIME_MAP));

interface FileEntry {
  absPath: string;
  mtime: number;
  size: number;
}

interface ScanStats {
  added: number;
  updated: number;
  moved: number;
  removed: number;
  errors: number;
  errorLog: string[];
}

const SCAN_DB_BATCH_SIZE = 500;

/**
 * Produces supported files without retaining the directory tree in JavaScript.
 * A large library used to build a FileEntry[] and then another Set of the same
 * paths before importing anything, which could exhaust the Node heap.
 */
function* walkBookFiles(dir: string, maxDepth = 10, depth = 0): Generator<FileEntry> {
  if (depth > maxDepth) return;

  let items: string[];
  try {
    items = readdirSync(dir);
  } catch {
    return;
  }

  for (const item of items) {
    // Skip hidden and underscore-prefixed dirs (except _unsorted at any level)
    if ((item.startsWith('_') && item !== '_unsorted') || item.startsWith('.')) continue;

    const absPath = join(dir, item);
    let st;
    try {
      st = statSync(absPath);
    } catch {
      continue;
    }

    // Skip symlinks
    if (st.isSymbolicLink()) continue;

    if (st.isDirectory()) {
      yield* walkBookFiles(absPath, maxDepth, depth + 1);
    } else if (st.isFile()) {
      const ext = item.split('.').pop()?.toLowerCase() || '';
      if (BOOK_EXTENSIONS.has(ext)) {
        yield {
          absPath,
          mtime: Math.floor(st.mtimeMs / 1000),
          size: st.size,
        };
      }
    }
  }
}

function scanStageSchemaName(jobId: number): string {
  if (!Number.isSafeInteger(jobId) || jobId < 1) {
    throw new Error('Invalid scan job id');
  }
  // Only an integer generated above becomes part of SQL, so this identifier
  // cannot be influenced by a request value.
  return `scan_stage_${jobId}`;
}

/**
 * Stores discovered paths in a per-scan temporary database file rather than
 * the V8 heap. The primary connection has temp_store=MEMORY for normal app
 * queries, therefore a TEMP TABLE here would still grow the process memory.
 */
function stageFilesForScan(
  db: ReturnType<typeof getDb>,
  stageSchema: string,
  rootAbsPath: string,
): number {
  // SQLite creates an automatically cleaned-up on-disk database for an empty
  // filename. ATTACH keeps that storage independent of the app's temp_store
  // setting and allows concurrent scans to use their own schema.
  db.prepare(`ATTACH DATABASE ? AS ${stageSchema}`).run('');
  db.exec(`
    CREATE TABLE ${stageSchema}.files (
      file_path TEXT PRIMARY KEY,
      file_mtime INTEGER NOT NULL,
      file_size INTEGER NOT NULL
    ) WITHOUT ROWID
  `);

  const insertFile = db.prepare(`
    INSERT INTO ${stageSchema}.files (file_path, file_mtime, file_size)
    VALUES (?, ?, ?)
  `);
  const insertBatch = db.transaction((batch: FileEntry[]) => {
    for (const file of batch) insertFile.run(file.absPath, file.mtime, file.size);
  });

  let total = 0;
  let batch: FileEntry[] = [];
  for (const file of walkBookFiles(rootAbsPath)) {
    batch.push(file);
    total++;
    if (batch.length === SCAN_DB_BATCH_SIZE) {
      insertBatch(batch);
      batch = [];
    }
  }
  if (batch.length > 0) insertBatch(batch);

  return total;
}

function sameFilesystemPath(left: string, right: string): boolean {
  const normalizedLeft = resolve(left);
  const normalizedRight = resolve(right);
  return process.platform === 'win32'
    ? normalizedLeft.toLowerCase() === normalizedRight.toLowerCase()
    : normalizedLeft === normalizedRight;
}

/**
 * Legacy directory scans predate the sources table, but book_files now
 * requires a source. Reuse a matching filesystem source or register one for
 * this root so scanner-created records are readable and safe to serve.
 */
function getOrCreateScanSourceId(rootAbsPath: string): number {
  const rootPath = resolve(rootAbsPath);
  const existing = sourceService.findAll('filesystem').find((source) => {
    const configuredPath = (source.config as { root_path?: unknown }).root_path;
    return typeof configuredPath === 'string' && sameFilesystemPath(configuredPath, rootPath);
  });
  if (existing) return existing.id;

  const result = sourceService.create('filesystem', `Library scan: ${basename(rootPath)}`, {
    root_path: rootPath,
    recursive: true,
  });
  if (!result.source) {
    throw new Error(`Could not register filesystem scan source: ${result.errors?.join(', ') || 'unknown error'}`);
  }
  return result.source.id;
}

function restoreScannedBook(db: ReturnType<typeof getDb>, bookId: number): boolean {
  return db.prepare(`UPDATE books SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL`)
    .run(bookId).changes > 0;
}

/**
 * Derives category hierarchy from a file's path relative to the library root.
 * Creates missing categories in the DB. Returns the leaf categoryId or null.
 */
function resolveCategoryFromPath(
  relPath: string,
  libraryId: number
): number | null {
  const db = getDb();
  // relPath is like "Фантастика/Космос/Книга.epub"
  const parts = relPath.split('/').slice(0, -1); // drop filename
  if (parts.length === 0 || parts[0] === '_unsorted') return null;

  let parentId: number | null = null;

  for (const part of parts) {
    const name = part;
    const slug = transliterate(name);

    // Find existing category
    let cat = db.prepare(
      `SELECT id FROM categories WHERE library_id = ? AND parent_id IS ? AND name = ?`
    ).get(libraryId, parentId, name) as { id: number } | undefined;

    if (!cat) {
      const uniqueSlug = ensureUniqueSlug(slug, libraryId);
      const newId = db.prepare(
        `INSERT INTO categories (library_id, parent_id, name, slug) VALUES (?, ?, ?, ?)`
      ).run(libraryId, parentId, name, uniqueSlug).lastInsertRowid as number;
      cat = { id: newId };
    }

    parentId = cat.id;
  }

  return parentId;
}

function transliterate(text: string): string {
  const map: Record<string, string> = {
    а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'yo',ж:'zh',з:'z',и:'i',й:'y',
    к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',
    х:'h',ц:'ts',ч:'ch',ш:'sh',щ:'shch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya',
  };
  return text
    .toLowerCase()
    .replace(/[а-яё]/g, (c) => map[c] ?? c)
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80) || 'category';
}

function ensureUniqueSlug(
  slug: string,
  libraryId: number
): string {
  const db = getDb();
  let candidate = slug;
  let counter = 2;
  while (
    db.prepare(
      `SELECT 1 FROM categories WHERE library_id = ? AND slug = ?`
    ).get(libraryId, candidate)
  ) {
    candidate = `${slug}-${counter}`;
    counter++;
  }
  return candidate;
}

/** Main scan function — runs asynchronously after the API responds */
export async function runScan(jobId: number, libraryId: number, rootAbsPath: string, coversPath?: string): Promise<void> {
  const db = getDb();
  const stats: ScanStats = { added: 0, updated: 0, moved: 0, removed: 0, errors: 0, errorLog: [] };
  let stageSchema: string | null = null;
  let hasAttachedStage = false;
  let scanCompleted = false;

  try {
    // ── Phase 1: Stage files ────────────────────────────────────────────────
    // Keep paths and stat data in SQLite, not in two large JavaScript arrays.
    stageSchema = scanStageSchemaName(jobId);
    hasAttachedStage = true;
    const totalFiles = stageFilesForScan(db, stageSchema, rootAbsPath);
    scanJobService.setTotal(jobId, totalFiles);
    const scanSourceId = getOrCreateScanSourceId(rootAbsPath);

    const getFilePage = db.prepare(`
      SELECT file_path, file_mtime, file_size
      FROM ${stageSchema}.files
      WHERE file_path > ?
      ORDER BY file_path
      LIMIT ?
    `);

    let processed = 0;
    let lastFilePath = '';

    while (true) {
      const fileRows = getFilePage.all(lastFilePath, SCAN_DB_BATCH_SIZE) as {
        file_path: string;
        file_mtime: number;
        file_size: number;
      }[];
      if (fileRows.length === 0) break;

      for (const row of fileRows) {
        const file: FileEntry = {
          absPath: row.file_path,
          mtime: row.file_mtime,
          size: row.file_size,
        };
        processed++;
        try {
        const existingByPath = bookFileService.findByPath(file.absPath);

        if (existingByPath) {
          const restored = restoreScannedBook(db, existingByPath.bookId);
          // Check if file changed
          if (
            existingByPath.fileMtime === file.mtime &&
            existingByPath.fileSize === file.size
          ) {
            if (restored) stats.updated++;
          } else {
            // File content changed — rehash and update
            const md5 = await hashFile(file.absPath);
            bookFileService.update(existingByPath.id!, {
              md5,
              fileSize: file.size,
              fileMtime: file.mtime,
            });
            stats.updated++;
          }
        } else {
          // New file or moved file — hash it
          const hash = await hashFile(file.absPath);
          const existingByHash = bookFileService.findByMd5(hash);

          if (existingByHash) {
            // Same content, different path → moved/renamed
            restoreScannedBook(db, existingByHash.bookId);
            bookFileService.update(existingByHash.id!, {
              filePath: file.absPath,
              fileSize: file.size,
              fileMtime: file.mtime,
              md5: hash,
            });
            stats.moved++;
          } else {
            // Genuinely new book
            const relPath = relative(rootAbsPath, file.absPath).replace(/\\/g, '/');
            const ext = file.absPath.split('.').pop()?.toLowerCase() || '';
            const format = FORMAT_MAP[ext] || 'EPUB';
            const filename = file.absPath.split(sep).pop() || '';

            // Extract metadata by creating a fake File object from disk
            // (metadataService expects a File — we pass a minimal stub)
            // Skip metadata extraction for files >100MB to avoid OOM
            const MAX_METADATA_SIZE = 100 * 1024 * 1024;
            let metadata: any = { title: filename.replace(/\.[^.]+$/, '') };
            if (EXTRACTABLE_EXTENSIONS.has(ext) && file.size <= MAX_METADATA_SIZE) {
              try {
                const { readFile } = await import('fs/promises');
                const fileBuffer = await readFile(file.absPath);
                const blob = new Blob([fileBuffer]);
                const mimeType = MIME_MAP[ext] || 'application/octet-stream';
                const fakeFile = new File([blob], filename, { type: mimeType });

                // Обложка извлекается и сохраняется сразу в coversPath (если нет файла)
                const extractOptions: ExtractOptions = {
                  filePath: file.absPath,
                  coversPath,
                };

                metadata = await metadataService.extract(fakeFile, format, extractOptions);
              } catch {
                // metadata stays as filename-based fallback
              }
            }

            // Save cover only if a real one was extracted
            const coverName = metadata.coverFileName || `${hash}.jpg`;
            if (metadata.coverImageBlobUrl) {
              const coversDir = join(/*turbopackIgnore: true*/ getDataDir(), 'covers');
              await mkdir(coversDir, { recursive: true });
              const coverPath = join(coversDir, coverName);
              try {
                const stripped = metadata.coverImageBlobUrl.replace(/^data:image\/[^;]+;base64,/, '');
                const coverBuffer = Buffer.from(stripped, 'base64');
                if (coverBuffer.length < 1024) {
                  console.warn(`[SCAN] cover for "${filename}": only ${coverBuffer.length} bytes (dataUrl prefix="${metadata.coverImageBlobUrl.substring(0, 40)}...")`);
                }
                await writeFile(coverPath, coverBuffer);
              } catch (err) {
                console.error(`[SCAN] cover write error for "${filename}":`, err);
              }
            }

            const normalized = normalizeBookMetadata(metadata);
            const title = normalized.title
              || cleanBookTitle(filename.replace(/\.[^/.]+$/, ''))
              || filename;
            const { genres, tags } = metadataService.processSubjects(metadata.subjects || []);
            const categoryId = resolveCategoryFromPath(relPath, libraryId);

            const book = db.transaction(() => {
              const created = bookService.create({
                primaryFormat: format as any,
                title,
                author: normalized.authors[0],
                authors: normalized.authors.length > 0 ? normalized.authors : undefined,
                language: normalized.language,
                description: normalized.description,
                subjects: metadata.subjects,
                genres: metadata.genres?.length ? metadata.genres : genres,
                tags: metadata.tags?.length ? metadata.tags : tags,
                series: metadata.series,
                seriesIndex: metadata.seriesIndex,
                coverPath: metadata.coverImageBlobUrl ? `/api/covers/${encodeURIComponent(coverName)}` : null,
                pages: metadata.pageCount,
                dateAdded: Math.floor(Date.now() / 1000),
                libraryId,
              }, { deferFilterCachePersistence: true });
              bookFileService.create({
                bookId: created.id!,
                sourceId: scanSourceId,
                format: ext,
                filePath: file.absPath,
                fileSize: file.size,
                md5: hash,
                fileMtime: file.mtime,
                isPrimary: true,
              });
              return created;
            })();

            if (categoryId) {
              try {
                db.prepare(
                  `INSERT OR IGNORE INTO books_to_categories (book_id, category_id) VALUES (?, ?)`
                ).run(book.id, categoryId);
              } catch {}
            }

            stats.added++;
          }
        }
      } catch (err: any) {
        stats.errors++;
        stats.errorLog.push(`${file.absPath}: ${err?.message || String(err)}`);
      }

        // Update progress every 5 files
        if (processed % 5 === 0 || processed === totalFiles) {
          try {
            scanJobService.updateProgress(jobId, processed, stats);
          } catch {
            // DB write failed — skip this progress update
          }
        }
      }

      lastFilePath = fileRows[fileRows.length - 1].file_path;
    }

    // ── Phase 2: Detect removed files ──────────────────────────────────────
    // Read only a small page at a time. The anti-join is backed by the
    // temporary table populated in phase 1, so neither DB rows nor paths are
    // materialized as a library-sized JavaScript collection.
    try {
      const getRemovedPage = db.prepare(`
        SELECT b.id, bf.file_path
        FROM books b
        JOIN book_files bf ON bf.book_id = b.id AND bf.is_primary = 1
        WHERE b.library_id = ?
          AND b.deleted_at IS NULL
          AND b.id > ?
          AND NOT EXISTS (
            SELECT 1
            FROM ${stageSchema}.files AS scanned
            WHERE scanned.file_path = bf.file_path
          )
        ORDER BY b.id
        LIMIT ?
      `);
      let lastBookId = 0;

      while (true) {
        const dbBooks = getRemovedPage.all(libraryId, lastBookId, SCAN_DB_BATCH_SIZE) as {
          id: number;
          file_path: string;
        }[];
        if (dbBooks.length === 0) break;

        for (const dbBook of dbBooks) {
          try {
            // Files in intentionally skipped directories are absent from the
            // temp table but remain on disk, so they must not be soft-deleted.
            if (!existsSync(dbBook.file_path)) {
              bookService.delete(dbBook.id, false, {
                deferFilterCachePersistence: true,
                libraryId,
              }); // soft delete
              stats.removed++;
            }
          } catch (err: any) {
            stats.errors++;
            stats.errorLog.push(`remove-check ${dbBook.file_path}: ${err?.message || String(err)}`);
          }
        }

        lastBookId = dbBooks[dbBooks.length - 1].id;
      }
    } catch (err: any) {
      stats.errors++;
      stats.errorLog.push(`Phase 2 failed: ${err?.message || String(err)}`);
    }

    // ── Finalize ───────────────────────────────────────────────────────────
    if (stats.added > 0 || stats.updated > 0 || stats.moved > 0 || stats.removed > 0) {
      // Keep the previous persisted snapshot while the worker scans, then
      // replace it atomically before publishing completion. Otherwise the
      // first catalog visitor has to synchronously recompute facets for the
      // whole library (several seconds on a 400k+ collection).
      try {
        bookService.recomputeFilterCache([libraryId]);
      } catch (error) {
        console.warn('[SCAN] failed to refresh filter cache:', error);
        // Do not serve stale facet counts indefinitely if the refresh failed.
        invalidateFiltersCache({ libraryIds: [libraryId] });
      }
    }

    scanJobService.markCompleted(jobId, totalFiles, processed, stats);
    scanCompleted = true;

  } catch (err: any) {
    scanJobService.markFailed(jobId, err);
  } finally {
    if (hasAttachedStage && stageSchema) {
      try {
        db.exec(`DETACH DATABASE ${stageSchema}`);
      } catch (error) {
        console.warn(`[SCAN] could not detach temporary scan database ${stageSchema}:`, error);
      }
    }
    if (!scanCompleted && (stats.added > 0 || stats.updated > 0 || stats.moved > 0 || stats.removed > 0)) {
      // A failed scan can still have written a partial set of changes. Make
      // the next metadata read correct even though it cannot use a refreshed
      // snapshot from the failed worker.
      invalidateFiltersCache({ libraryIds: [libraryId] });
    }
  }
}
