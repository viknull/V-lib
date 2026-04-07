import { getDb } from '@/libs/database';
import { bookService } from '@/services/bookService';
import { metadataService } from '@/services/metadataService';
import { hashFile, getDataDir, sanitizeFilename, resolveLibraryPath } from '@/utils/fileUtils';
import { readdirSync, statSync, existsSync } from 'fs';
import { join, relative, sep } from 'path';
import { writeFile, mkdir } from 'fs/promises';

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

/** Recursively walks rootPath, collecting book files up to maxDepth levels deep. */
function collectFiles(dir: string, maxDepth = 10, depth = 0): FileEntry[] {
  if (depth > maxDepth) return [];
  const entries: FileEntry[] = [];

  let items: string[];
  try {
    items = readdirSync(dir);
  } catch {
    return [];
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
      entries.push(...collectFiles(absPath, maxDepth, depth + 1));
    } else if (st.isFile()) {
      const ext = item.split('.').pop()?.toLowerCase() || '';
      if (BOOK_EXTENSIONS.has(ext)) {
        entries.push({
          absPath,
          mtime: Math.floor(st.mtimeMs / 1000),
          size: st.size,
        });
      }
    }
  }

  return entries;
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
      const uniqueSlug = ensureUniqueSlug(slug, libraryId, parentId);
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
  libraryId: number,
  parentId: number | null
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

/** Updates scan_job progress in DB */
function updateJobProgress(
  jobId: number,
  processed: number,
  stats: Partial<ScanStats>
): void {
  const db = getDb();
  db.prepare(`
    UPDATE scan_jobs SET
      processed_files = ?,
      added = ?, updated = ?, moved = ?, removed = ?, errors = ?
    WHERE id = ?
  `).run(
    processed,
    stats.added ?? 0,
    stats.updated ?? 0,
    stats.moved ?? 0,
    stats.removed ?? 0,
    stats.errors ?? 0,
    jobId
  );
}

/** Main scan function — runs asynchronously after the API responds */
export async function runScan(jobId: number, libraryId: number, rootAbsPath: string): Promise<void> {
  const db = getDb();
  const stats: ScanStats = { added: 0, updated: 0, moved: 0, removed: 0, errors: 0, errorLog: [] };

  try {
    // ── Phase 1: Collect files ──────────────────────────────────────────────
    const files = collectFiles(rootAbsPath);
    db.prepare(`UPDATE scan_jobs SET total_files = ? WHERE id = ?`).run(files.length, jobId);

    // Build a set of discovered paths for phase 2
    const discoveredPaths = new Set<string>(files.map((f) => f.absPath));

    let processed = 0;

    for (const file of files) {
      processed++;
      try {
        const existingByPath = bookService.findByPath(file.absPath);

        if (existingByPath) {
          // Check if file changed
          if (
            (existingByPath as any).fileMtime === file.mtime &&
            existingByPath.totalFileSize === file.size
          ) {
            // Unchanged — skip
          } else {
            // File content changed — rehash and update
            const newHash = await hashFile(file.absPath);
            bookService.update(existingByPath.id!, {
              totalFileSize: file.size,
            } as any);
            stats.updated++;
          }
        } else {
          // New file or moved file — hash it
          const hash = await hashFile(file.absPath);
          const existingByHash = bookService.findByMd5(hash);

          if (existingByHash) {
            // Same content, different path → moved/renamed
            bookService.update(existingByHash.id!, {
              primaryFilePath: file.absPath,
              totalFileSize: file.size,
            } as any);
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
                metadata = await metadataService.extract(fakeFile, format);
              } catch {
                // metadata stays as filename-based fallback
              }
            }

            // Save cover only if a real one was extracted
            if (metadata.coverImageBlobUrl) {
              const coversDir = join(getDataDir(), 'covers');
              await mkdir(coversDir, { recursive: true });
              const coverPath = join(coversDir, `${hash}.jpg`);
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

            const { genres, tags } = metadataService.processSubjects(metadata.subjects || []);
            const categoryId = resolveCategoryFromPath(relPath, libraryId);

            const book = bookService.create({
              primaryFormat: format as any,
              title: metadata.title || filename,
              author: metadata.author,
              authors: metadata.authors?.length ? metadata.authors : undefined,
              language: metadata.language,
              description: metadata.description,
              subjects: metadata.subjects,
              genres: metadata.genres?.length ? metadata.genres : genres,
              tags: metadata.tags?.length ? metadata.tags : tags,
              series: metadata.series,
              seriesIndex: metadata.seriesIndex,
              coverPath: metadata.coverImageBlobUrl ? `/api/covers/${hash}` : null,
              primaryFilePath: file.absPath,
              totalFileSize: file.size,
              pages: metadata.pageCount,
              dateAdded: Math.floor(Date.now() / 1000),
              libraryId,
            });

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
      if (processed % 5 === 0 || processed === files.length) {
        try {
          updateJobProgress(jobId, processed, stats);
        } catch {
          // DB write failed — skip this progress update
        }
      }
    }

    // ── Phase 2: Detect removed files ──────────────────────────────────────
    // Find all DB books for this library whose paths are not in the discovered set
    try {
      const dbBooks = db.prepare(`
        SELECT b.id, bf.file_path
        FROM books b
        JOIN book_library_memberships blm ON blm.book_id = b.id AND blm.library_id = ?
        JOIN book_files bf ON bf.book_id = b.id AND bf.is_primary = 1
        WHERE b.deleted_at IS NULL
      `).all(libraryId) as { id: number; file_path: string }[];

      for (const dbBook of dbBooks) {
        try {
          if (!discoveredPaths.has(dbBook.file_path) && !existsSync(dbBook.file_path)) {
            bookService.delete(dbBook.id, false); // soft delete
            stats.removed++;
          }
        } catch (err: any) {
          stats.errors++;
          stats.errorLog.push(`remove-check ${dbBook.file_path}: ${err?.message || String(err)}`);
        }
      }
    } catch (err: any) {
      stats.errors++;
      stats.errorLog.push(`Phase 2 failed: ${err?.message || String(err)}`);
    }

    // ── Finalize ───────────────────────────────────────────────────────────
    db.prepare(`
      UPDATE scan_jobs SET
        status = 'completed',
        total_files = ?,
        processed_files = ?,
        added = ?, updated = ?, moved = ?, removed = ?, errors = ?,
        error_log = ?,
        completed_at = datetime('now')
      WHERE id = ?
    `).run(
      files.length, processed,
      stats.added, stats.updated, stats.moved, stats.removed, stats.errors,
      stats.errorLog.length > 0 ? JSON.stringify(stats.errorLog) : null,
      jobId
    );

  } catch (err: any) {
    db.prepare(`
      UPDATE scan_jobs SET
        status = 'failed',
        error_log = ?,
        completed_at = datetime('now')
      WHERE id = ?
    `).run(JSON.stringify([String(err)]), jobId);
  }
}
