import { getDb } from '@/libs/database';
import { bookFileService } from '@/services/bookFileService';
import { bookService } from '@/services/bookService';
import { metadataService } from '@/services/metadataService';
import { cleanBookTitle, normalizeBookMetadata } from '@/services/metadata/metadataNormalizer';
import {
  getDataDir,
  hashBuffer,
  resolveUniqueFilename,
  sanitizeFilename,
} from '@/utils/fileUtils';
import { mkdir, stat, writeFile } from 'fs/promises';
import { join } from 'path';

const MAX_FILE_SIZE = 500 * 1024 * 1024;

const FORMAT_MAP: Record<string, string> = {
  epub: 'EPUB',
  fb2: 'FB2',
  fbz: 'FBZ',
  pdf: 'PDF',
  mobi: 'MOBI',
  azw: 'AZW',
  azw3: 'AZW3',
  cbz: 'CBZ',
  txt: 'TXT',
  md: 'MD',
  djvu: 'DJVU',
};

export interface UploadLibrary {
  id: number;
  slug: string;
}

export class BookUploadError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = 'BookUploadError';
  }
}

export interface UploadBookInput {
  file: File | null;
  libraryId: number;
  categoryId: number | null;
}

export interface UploadBookResult {
  book: unknown;
  statusCode: 200 | 201;
}

function getFormatForFile(file: File): { ext: string; format: string } {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const format = FORMAT_MAP[ext];
  if (!format) {
    throw new BookUploadError(`Unsupported format: ${ext}`, 400);
  }
  return { ext, format };
}

function safeUploadedFilename(filename: string, ext: string): string {
  const originalDotIdx = filename.lastIndexOf('.');
  const originalBase = originalDotIdx > 0 ? filename.slice(0, originalDotIdx) : filename;
  const safeBase = sanitizeFilename(originalBase);
  return `${safeBase}.${ext}`;
}

export const bookUploadService = {
  async uploadBook(input: UploadBookInput): Promise<UploadBookResult> {
    const { file, libraryId, categoryId } = input;

    if (!file) {
      throw new BookUploadError('No file provided', 400);
    }
    if (file.size > MAX_FILE_SIZE) {
      throw new BookUploadError(
        `File too large. Maximum size is ${MAX_FILE_SIZE / 1024 / 1024} MB`,
        400,
      );
    }

    const { ext, format } = getFormatForFile(file);
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const hash = hashBuffer(buffer);

    const library = this.findLibrary(libraryId);
    if (!library) {
      throw new BookUploadError('Library not found', 404);
    }

    const rootPath = `libraries/${library.slug}`;
    const catRelPath = this.getCategoryRelPath(libraryId, categoryId);
    const targetDir = join(/*turbopackIgnore: true*/ getDataDir(), rootPath, catRelPath);
    await mkdir(targetDir, { recursive: true });

    const safeFilename = safeUploadedFilename(file.name, ext);
    const uniqueFilename = await resolveUniqueFilename(targetDir, safeFilename);
    const filePath = join(targetDir, uniqueFilename);
    await writeFile(filePath, buffer);

    const stats = await stat(filePath);
    const fileMtime = Math.floor(stats.mtimeMs / 1000);
    const uploadSourceId = this.getUploadSourceId();

    const existingByHash = bookService.findByMd5(hash);
    if (existingByHash) {
      if (existingByHash.deletedAt) {
        bookService.restore(existingByHash.id!);
      }
      bookFileService.createIfNotExists({
        bookId: existingByHash.id!,
        sourceId: uploadSourceId,
        format: format.toLowerCase(),
        filePath,
        fileSize: file.size,
        md5: hash,
        fileMtime,
        isPrimary: true,
      });
      const updated = bookService.findById(existingByHash.id!);
      console.log(`[UPLOAD] ♻️  Duplicate (ID: ${existingByHash.id}), updated path`);
      return { book: updated, statusCode: 200 };
    }

    console.log(`\n[UPLOAD] Extracting metadata: ${file.name} (${format})`);
    const metadata = await metadataService.extract(file, format);
    const normalized = normalizeBookMetadata(metadata);
    const title = normalized.title
      || cleanBookTitle(file.name.replace(/\.[^/.]+$/, ''))
      || file.name;
    const authors = normalized.authors;

    const coversDir = join(/*turbopackIgnore: true*/ getDataDir(), 'covers');
    await mkdir(coversDir, { recursive: true });
    const coverName = metadata.coverFileName || `${hash}.jpg`;
    const coverPath = join(coversDir, coverName);
    if (metadata.coverImageBlobUrl) {
      const coverBuffer = Buffer.from(
        metadata.coverImageBlobUrl.replace(/^data:image\/\w+;base64,/, ''),
        'base64',
      );
      await writeFile(coverPath, coverBuffer);
    }

    const { genres, tags } = metadataService.processSubjects(metadata.subjects || []);

    const book = bookService.create({
      title,
      author: authors[0],
      authors,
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
    });

    bookFileService.create({
      bookId: book.id!,
      sourceId: uploadSourceId,
      format: format.toLowerCase(),
      filePath,
      fileSize: file.size,
      md5: hash,
      fileMtime,
      isPrimary: true,
    });

    this.assignBookToCategory(book.id!, categoryId);

    console.log(`[UPLOAD] ✅ Added (ID: ${book.id}) → ${filePath}`);
    return { book, statusCode: 201 };
  },

  getUploadSourceId(): number {
    const db = getDb();
    const existing = db.prepare(
      `SELECT id FROM sources WHERE type = 'upload' LIMIT 1`
    ).get() as { id: number } | undefined;
    if (existing) return existing.id;

    const result = db.prepare(
      `INSERT INTO sources (type, name, config, status) VALUES ('upload', 'Direct Upload', '{}', 'active')`
    ).run();
    return result.lastInsertRowid as number;
  },

  findLibrary(libraryId: number): UploadLibrary | undefined {
    const db = getDb();
    return db.prepare(`SELECT id, slug FROM libraries WHERE id = ?`).get(libraryId) as UploadLibrary | undefined;
  },

  getCategoryRelPath(libraryId: number, categoryId: number | null): string {
    if (!categoryId) return '_unsorted';

    const db = getDb();
    const parts: string[] = [];
    let currentId: number | null = categoryId;

    while (currentId !== null) {
      const cat = db.prepare(
        `SELECT id, name, parent_id FROM categories WHERE id = ? AND library_id = ?`
      ).get(currentId, libraryId) as { id: number; name: string; parent_id: number | null } | undefined;

      if (!cat) break;
      parts.unshift(sanitizeFilename(cat.name));
      currentId = cat.parent_id;
    }

    return parts.length > 0 ? parts.join('/') : '_unsorted';
  },

  assignBookToCategory(bookId: number, categoryId: number | null): void {
    if (!categoryId) return;

    const db = getDb();
    db.prepare(
      `INSERT OR IGNORE INTO books_to_categories (book_id, category_id) VALUES (?, ?)`
    ).run(bookId, categoryId);
  },
};
