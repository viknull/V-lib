import '@/libs/polyfills';
import { NextRequest, NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { bookFileService } from '@/services/bookFileService';
import { metadataService } from '@/services/metadataService';
import { requireAuth } from '@/libs/requireAuth';
import { getDb } from '@/libs/database';
import {
  getDataDir,
  sanitizeFilename,
  resolveUniqueFilename,
  hashBuffer,
  resolveLibraryPath,
} from '@/utils/fileUtils';
import { join } from 'path';
import { mkdir, writeFile, stat } from 'fs/promises';

const MAX_FILE_SIZE = 500 * 1024 * 1024; // 500 MB

/** Returns the id of the virtual "upload" source, creating it if absent. */
function getUploadSourceId(): number {
  const db = getDb();
  const existing = db.prepare(
    `SELECT id FROM sources WHERE type = 'upload' LIMIT 1`
  ).get() as { id: number } | undefined;
  if (existing) return existing.id;
  const result = db.prepare(
    `INSERT INTO sources (type, name, config, status) VALUES ('upload', 'Direct Upload', '{}', 'active')`
  ).run();
  return result.lastInsertRowid as number;
}

const FORMAT_MAP: Record<string, string> = {
  epub: 'EPUB', fb2: 'FB2', fbz: 'FBZ', pdf: 'PDF',
  mobi: 'MOBI', azw: 'AZW', azw3: 'AZW3', cbz: 'CBZ',
  txt: 'TXT', md: 'MD', djvu: 'DJVU',
};

/** Resolves the category path relative to library root, given a categoryId */
async function getCategoryRelPath(libraryId: number, categoryId: number | null): Promise<string> {
  if (!categoryId) return '_unsorted';

  const db = getDb();

  // Walk up the category tree to build the path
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
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const formData = await request.formData();
    const file = formData.get('file') as File;
    const libraryId = formData.get('libraryId') ? Number(formData.get('libraryId')) : 1;
    const categoryId = formData.get('categoryId') ? Number(formData.get('categoryId')) : null;

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }
    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { error: `File too large. Maximum size is ${MAX_FILE_SIZE / 1024 / 1024} MB` },
        { status: 400 }
      );
    }

    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const format = FORMAT_MAP[ext];
    if (!format) {
      return NextResponse.json({ error: `Unsupported format: ${ext}` }, { status: 400 });
    }

    // Read file into buffer (FormData already loaded it into memory)
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const hash = hashBuffer(buffer);

    // Get library root path
    const db = getDb();
    const library = db.prepare(`SELECT id, slug FROM libraries WHERE id = ?`).get(libraryId) as
      | { id: number; slug: string }
      | undefined;

    if (!library) {
      return NextResponse.json({ error: 'Library not found' }, { status: 404 });
    }

    const rootPath = `libraries/${library.slug}`;
    const catRelPath = await getCategoryRelPath(libraryId, categoryId);

    // Sanitize original filename
    const originalDotIdx = file.name.lastIndexOf('.');
    const originalBase = originalDotIdx > 0 ? file.name.slice(0, originalDotIdx) : file.name;
    const safeBase = sanitizeFilename(originalBase);
    const safeFilename = `${safeBase}.${ext}`;

    // Determine target directory and resolve name conflicts
    const targetDir = join(getDataDir(), rootPath, catRelPath);
    await mkdir(targetDir, { recursive: true });
    const uniqueFilename = await resolveUniqueFilename(targetDir, safeFilename);
    const filePath = join(targetDir, uniqueFilename);

    // Save file to disk
    await writeFile(filePath, buffer);

    // Get mtime after writing
    const stats = await stat(filePath);
    const fileMtime = Math.floor(stats.mtimeMs / 1000);

    // Check for duplicate by hash
    const uploadSourceId = getUploadSourceId();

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
      return NextResponse.json({ book: updated }, { status: 200 });
    }

    // Extract metadata
    console.log(`\n[UPLOAD] Extracting metadata: ${file.name} (${format})`);
    let metadata = await metadataService.extract(file, format);

    if (!metadata.coverImageBlobUrl) {
      metadata.coverImageBlobUrl = metadataService.createPlaceholderCover(metadata.title);
    }

    // Save cover
    const coversDir = join(getDataDir(), 'covers');
    await mkdir(coversDir, { recursive: true });
    const coverPath = join(coversDir, `${hash}.jpg`);
    if (metadata.coverImageBlobUrl) {
      const coverBuffer = Buffer.from(
        metadata.coverImageBlobUrl.replace(/^data:image\/\w+;base64,/, ''),
        'base64'
      );
      await writeFile(coverPath, coverBuffer);
    }

    const { genres, tags } = metadataService.processSubjects(metadata.subjects || []);

    const book = bookService.create({
      title: metadata.title,
      author: metadata.author,
      language: metadata.language,
      description: metadata.description,
      subjects: metadata.subjects,
      genres: metadata.genres?.length ? metadata.genres : genres,
      tags: metadata.tags?.length ? metadata.tags : tags,
      series: metadata.series,
      seriesIndex: metadata.seriesIndex,
      coverPath: metadata.coverImageBlobUrl ? `/api/covers/${hash}` : null,
      pages: metadata.pageCount,
      dateAdded: Math.floor(Date.now() / 1000),
      libraryId,
    });

    // Create the book file entry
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

    // Assign to category if provided
    if (categoryId) {
      db.prepare(
        `INSERT OR IGNORE INTO books_to_categories (book_id, category_id) VALUES (?, ?)`
      ).run(book.id, categoryId);
    }

    console.log(`[UPLOAD] ✅ Added (ID: ${book.id}) → ${filePath}`);
    return NextResponse.json({ book }, { status: 201 });
  } catch (error) {
    console.error('[UPLOAD] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
