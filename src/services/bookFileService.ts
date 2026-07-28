import { realpath, stat } from 'fs/promises';
import { resolve, sep } from 'path';
import type { FileContentStream } from '@/services/importers/types';
import { getDb } from '@/libs/database';
import { getDataDir } from '@/utils/fileUtils';
import { sourceService } from '@/services/sourceService';
import { getImporter } from '@/services/importers';
import type { Book } from '@/types';
import type { BookFile } from '@/types/library';

export class BookFileServiceError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'BookFileServiceError';
  }
}

export type BookFilePayload = {
  kind: 'buffer';
  content: Buffer;
  mimeType: string;
  downloadName: string;
  size: number;
} | {
  kind: 'stream';
  stream: FileContentStream['stream'];
  mimeType: string;
  downloadName: string;
  size?: number;
} | {
  kind: 'file';
  filePath: string;
  mimeType: string;
  downloadName: string;
  size: number;
};

interface SourceRootRow {
  config: string;
}

function mapBookFile(row: any): BookFile {
  if (!row) return undefined as any;
  return {
    id: row.id,
    bookId: row.book_id,
    sourceId: row.source_id,
    format: row.format,
    filePath: row.file_path,
    fileSize: row.file_size,
    md5: row.md5,
    fileMtime: row.file_mtime,
    isPrimary: !!row.is_primary,
    createdAt: row.created_at,
  };
}

function getMimeType(format: string): string {
  const mimeTypes: Record<string, string> = {
    epub: 'application/epub+zip',
    fb2: 'application/x-fictionbook+xml',
    pdf: 'application/pdf',
    mobi: 'application/x-mobipocket-ebook',
    azw3: 'application/vnd.amazon.mobi8-ebook',
    cbz: 'application/vnd.comicbook+zip',
    txt: 'text/plain',
    md: 'text/markdown',
    djvu: 'image/vnd.djvu',
  };
  return mimeTypes[format] || 'application/octet-stream';
}

function isPathInside(path: string, root: string): boolean {
  const normalizedPath = resolve(path);
  const normalizedRoot = resolve(root);
  const candidate = process.platform === 'win32' ? normalizedPath.toLowerCase() : normalizedPath;
  const boundary = process.platform === 'win32' ? normalizedRoot.toLowerCase() : normalizedRoot;
  return candidate === boundary || candidate.startsWith(boundary + sep);
}

function resolveSourceRoot(rootPath: string, dataDir: string): string {
  const isAbsolute = rootPath.startsWith('/') || rootPath.startsWith('\\\\') || /^[A-Za-z]:/.test(rootPath);
  return resolve(isAbsolute ? rootPath : resolve(dataDir, rootPath));
}

function assertAllowedFilesystemPath(filePath: string): void {
  const resolved = resolve(filePath);
  const dataDir = resolve(/*turbopackIgnore: true*/ getDataDir());
  const inDataDir = isPathInside(resolved, dataDir);

  let inSource = false;
  if (!inDataDir) {
    const db = getDb();
    const sources = db.prepare(`SELECT config FROM sources`).all() as SourceRootRow[];
    for (const src of sources) {
      let cfg: Record<string, unknown>;
      try {
        cfg = JSON.parse(src.config || '{}') as Record<string, unknown>;
      } catch {
        continue;
      }
      const paths: string[] = [
        cfg.root_path,
        cfg.archives_path,
        cfg.books_path,
      ].filter((value): value is string => typeof value === 'string' && value.length > 0);

      for (const path of paths) {
        if (isPathInside(resolved, resolveSourceRoot(path, dataDir))) {
          inSource = true;
          break;
        }
      }
      if (inSource) break;
    }
  }

  if (!inDataDir && !inSource) {
    throw new BookFileServiceError('Invalid file path', 400);
  }
}

async function resolveAllowedFile(filePath: string): Promise<{ path: string; size: number }> {
  let resolvedPath: string;
  try {
    // Check the canonical target, rather than the supplied path, so a symlink
    // inside data/ cannot expose an arbitrary file outside configured roots.
    resolvedPath = await realpath(resolve(filePath));
  } catch {
    throw new BookFileServiceError('Book file not found', 404);
  }

  assertAllowedFilesystemPath(resolvedPath);
  try {
    const info = await stat(resolvedPath);
    if (!info.isFile()) throw new BookFileServiceError('Book file is not a regular file', 400);
    return { path: resolvedPath, size: info.size };
  } catch (error) {
    if (error instanceof BookFileServiceError) throw error;
    throw new BookFileServiceError('Book file not found', 404);
  }
}

function getRequestedFormatFile(bookId: number, format: string): { filePath: string; fileFormat: string } {
  const db = getDb();
  const row = db.prepare(
    `SELECT file_path, format FROM book_files WHERE book_id = ? AND format = ? LIMIT 1`
  ).get(bookId, format.toLowerCase()) as { file_path: string; format: string } | undefined;
  if (!row) {
    throw new BookFileServiceError(`Format ${format} not available`, 404);
  }
  return { filePath: row.file_path, fileFormat: row.format };
}

function getPrimaryBookFile(book: Book): { filePath: string; fileFormat: string } {
  if (!book.primaryFilePath) {
    throw new BookFileServiceError('No file path available', 404);
  }
  return {
    filePath: book.primaryFilePath,
    fileFormat: (book.primaryFormat ?? book.primaryFilePath.split('.').pop() ?? '').toLowerCase(),
  };
}

async function readVirtualFile(filePath: string, includeCover: boolean): Promise<Buffer | FileContentStream> {
  const virtualMatch = filePath.match(/^(\w+):\/\/(\d+)\//);
  if (!virtualMatch) throw new BookFileServiceError('Invalid virtual file path', 400);

  const sourceId = parseInt(virtualMatch[2], 10);
  const source = sourceService.findById(sourceId);
  if (!source) {
    throw new BookFileServiceError('Source not found', 404);
  }

  try {
    const importer = getImporter(source.type);
    const stream = await importer.getFileStream?.(source.config, filePath, { includeCover });
    if (stream) return stream;
    return await importer.getFileContent(source.config, filePath, { includeCover });
  } catch (err) {
    throw new BookFileServiceError('Failed to extract file from archive', 500, String(err));
  }
}

export const bookFileService = {
  /** Get all files for a book */
  findByBookId(bookId: number): BookFile[] {
    const db = getDb();
    return db.prepare(`
      SELECT * FROM book_files WHERE book_id = ? ORDER BY is_primary DESC, format ASC
    `).all(bookId).map(mapBookFile);
  },

  /** Get the primary file for a book */
  getPrimary(bookId: number): BookFile | undefined {
    const db = getDb();
    return mapBookFile(db.prepare(`
      SELECT * FROM book_files WHERE book_id = ? ORDER BY is_primary DESC LIMIT 1
    `).get(bookId));
  },

  /** Get file by MD5 hash — for deduplication */
  findByMd5(md5: string): BookFile | undefined {
    const db = getDb();
    return mapBookFile(db.prepare(`
      SELECT * FROM book_files WHERE md5 = ? LIMIT 1
    `).get(md5));
  },

  /** Get file by path */
  findByPath(filePath: string): BookFile | undefined {
    const db = getDb();
    return mapBookFile(db.prepare(`
      SELECT * FROM book_files WHERE file_path = ? LIMIT 1
    `).get(filePath));
  },

  /** Find all files from a specific source */
  findBySourceId(sourceId: number, limit = 100, offset = 0): BookFile[] {
    const db = getDb();
    return db.prepare(`
      SELECT * FROM book_files WHERE source_id = ? ORDER BY id LIMIT ? OFFSET ?
    `).all(sourceId, limit, offset).map(mapBookFile);
  },

  /** Add a file to a book */
  create(file: Omit<BookFile, 'id' | 'createdAt'>): BookFile {
    const db = getDb();

    if (file.isPrimary) {
      db.prepare(`UPDATE book_files SET is_primary = 0 WHERE book_id = ?`).run(file.bookId);
    }

    const result = db.prepare(`
      INSERT INTO book_files (book_id, source_id, format, file_path, file_size, md5, file_mtime, is_primary, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, unixepoch())
    `).run(
      file.bookId, file.sourceId, file.format.toLowerCase(), file.filePath,
      file.fileSize || null, file.md5 || null, file.fileMtime || null,
      file.isPrimary ? 1 : 0,
    );

    return { ...file, id: result.lastInsertRowid as number, createdAt: Math.floor(Date.now() / 1000) };
  },

  /** Add file if not already present (by md5 or path) */
  createIfNotExists(file: Omit<BookFile, 'id' | 'createdAt'>): { bookFile: BookFile; isNew: boolean } {
    if (file.md5) {
      const existing = this.findByMd5(file.md5);
      if (existing) {
        return { bookFile: existing, isNew: false };
      }
    }

    const existingByPath = this.findByPath(file.filePath);
    if (existingByPath) {
      return { bookFile: existingByPath, isNew: false };
    }

    return { bookFile: this.create(file), isNew: true };
  },

  /** Update file metadata or its resolved path after a filesystem move. */
  update(id: number, updates: Partial<Pick<BookFile, 'filePath' | 'md5' | 'fileSize' | 'fileMtime' | 'isPrimary'>>): void {
    const db = getDb();
    const fields: string[] = [];
    const values: any[] = [];

    const oldPath = updates.filePath !== undefined
      ? db.prepare(`SELECT source_id, file_path FROM book_files WHERE id = ?`).get(id) as
        | { source_id: number; file_path: string }
        | undefined
      : undefined;
    if (updates.filePath !== undefined) { fields.push('file_path = ?'); values.push(updates.filePath); }
    if (updates.md5 !== undefined) { fields.push('md5 = ?'); values.push(updates.md5); }
    if (updates.fileSize !== undefined) { fields.push('file_size = ?'); values.push(updates.fileSize); }
    if (updates.fileMtime !== undefined) { fields.push('file_mtime = ?'); values.push(updates.fileMtime); }
    if (updates.isPrimary !== undefined) {
      fields.push('is_primary = ?');
      values.push(updates.isPrimary ? 1 : 0);
      if (updates.isPrimary) {
        const file = mapBookFile(db.prepare(`SELECT * FROM book_files WHERE id = ?`).get(id));
        if (file) {
          db.prepare(`UPDATE book_files SET is_primary = 0 WHERE book_id = ? AND id != ?`).run(file.bookId, id);
        }
      }
    }

    if (fields.length === 0) return;
    values.push(id);
    db.transaction(() => {
      if (oldPath && updates.filePath !== oldPath.file_path) {
        db.prepare(`DELETE FROM book_file_identities WHERE source_id = ? AND file_path = ?`)
          .run(oldPath.source_id, oldPath.file_path);
      }
      db.prepare(`UPDATE book_files SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    })();
  },

  /** Delete a file record */
  delete(id: number): boolean {
    const db = getDb();
    return db.transaction(() => {
      const file = db.prepare(`SELECT source_id, file_path FROM book_files WHERE id = ?`).get(id) as
        | { source_id: number; file_path: string }
        | undefined;
      if (!file) return false;
      db.prepare(`DELETE FROM book_file_identities WHERE source_id = ? AND file_path = ?`)
        .run(file.source_id, file.file_path);
      return db.prepare(`DELETE FROM book_files WHERE id = ?`).run(id).changes > 0;
    })();
  },

  /** Delete all files from a source */
  deleteBySource(sourceId: number): number {
    const db = getDb();
    return db.transaction(() => {
      db.prepare(`DELETE FROM book_file_identities WHERE source_id = ?`).run(sourceId);
      return db.prepare(`DELETE FROM book_files WHERE source_id = ?`).run(sourceId).changes;
    })();
  },

  /** Get available formats for a book */
  getFormats(bookId: number): string[] {
    const db = getDb();
    return (db.prepare(`
      SELECT DISTINCT format FROM book_files WHERE book_id = ? ORDER BY format
    `).all(bookId) as { format: string }[]).map(r => r.format);
  },

  /** Get file for a book in specific format */
  getByFormat(bookId: number, format: string): BookFile | undefined {
    const db = getDb();
    return mapBookFile(db.prepare(`
      SELECT * FROM book_files WHERE book_id = ? AND format = ? LIMIT 1
    `).get(bookId, format.toLowerCase()));
  },

  /** Get total file size across all files for a book */
  getTotalSize(bookId: number): number {
    const db = getDb();
    const result = db.prepare(`
      SELECT COALESCE(SUM(file_size), 0) as total FROM book_files WHERE book_id = ?
    `).get(bookId) as { total: number };
    return result.total;
  },

  /** Batch: reassign all files from one book to another (used during dedup merge) */
  reassignFiles(fromBookId: number, toBookId: number): number {
    const db = getDb();
    db.prepare(`UPDATE book_files SET is_primary = 0 WHERE book_id = ?`).run(fromBookId);
    return db.prepare(`UPDATE book_files SET book_id = ? WHERE book_id = ?`).run(toBookId, fromBookId).changes;
  },

  async getBookFilePayload(book: Book, options: { format?: string | null; download?: boolean } = {}): Promise<BookFilePayload> {
    const requested = options.format
      ? getRequestedFormatFile(book.id!, options.format)
      : getPrimaryBookFile(book);

    const { filePath } = requested;
    const fileFormat = requested.fileFormat.toLowerCase();
    const virtualMatch = filePath.match(/^(\w+):\/\/(\d+)\//);
    const safeTitle = book.title.replace(/[<>:"/\\|?*]/g, '_');
    if (virtualMatch) {
      const content = await readVirtualFile(filePath, options.download === true);
      if (!Buffer.isBuffer(content)) {
        return {
          kind: 'stream',
          stream: content.stream,
          mimeType: getMimeType(fileFormat),
          downloadName: `${safeTitle}.${fileFormat}`,
          size: content.size,
        };
      }
      return {
        kind: 'buffer',
        content,
        mimeType: getMimeType(fileFormat),
        downloadName: `${safeTitle}.${fileFormat}`,
        size: content.length,
      };
    }

    const localFile = await resolveAllowedFile(filePath);
    return {
      kind: 'file',
      filePath: localFile.path,
      mimeType: getMimeType(fileFormat),
      downloadName: `${safeTitle}.${fileFormat}`,
      size: localFile.size,
    };
  },
};
