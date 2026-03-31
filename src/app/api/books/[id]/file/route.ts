import { NextRequest, NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { requireAuth } from '@/libs/requireAuth';
import { readFile } from 'fs/promises';
import { getDataDir } from '@/utils/fileUtils';
import { getDb } from '@/libs/database';
import { resolve, sep } from 'path';
import { sourceService } from '@/services/sourceService';
import { getImporter } from '@/services/importers';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id } = await params;
    const book = bookService.findByIdOrMd5(id);
    if (!book) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    if (!book.primaryFilePath) {
      console.error(`[file route] book ${id}: no primaryFilePath`);
      return NextResponse.json({ error: 'No file path available' }, { status: 404 });
    }

    console.log(`[file route] book ${id}: primaryFilePath="${book.primaryFilePath}"`);

    let content: Buffer;

    // Virtual path from INPX (or other archive-based) sources: inpx://sourceId/folder/file.ext
    const virtualMatch = book.primaryFilePath.match(/^(\w+):\/\/(\d+)\//);
    if (virtualMatch) {
      const sourceId = parseInt(virtualMatch[2], 10);
      console.log(`[file route] virtual path detected, scheme="${virtualMatch[1]}" sourceId=${sourceId}`);

      const source = sourceService.findById(sourceId);
      if (!source) {
        console.error(`[file route] source ${sourceId} not found`);
        return NextResponse.json({ error: 'Source not found' }, { status: 404 });
      }
      console.log(`[file route] source type="${source.type}", config=${JSON.stringify(source.config)}`);

      try {
        const download = request.nextUrl.searchParams.get('download') === '1';
        const importer = getImporter(source.type);
        content = await importer.getFileContent(source.config, book.primaryFilePath, { includeCover: download });
        console.log(`[file route] extracted ${content.length} bytes via importer (download=${download})`);
      } catch (err) {
        console.error(`[file route] importer.getFileContent failed:`, err);
        return NextResponse.json({ error: 'Failed to extract file from archive', detail: String(err) }, { status: 500 });
      }
    } else {
      // Real filesystem path — path traversal guard
      const resolved = resolve(book.primaryFilePath);
      const dataDir = resolve(getDataDir());
      const inDataDir = resolved.startsWith(dataDir + sep) || resolved.startsWith(dataDir + '/');

      let inSource = false;
      if (!inDataDir) {
        const db = getDb();
        const sources = db.prepare(`SELECT type, config FROM sources`).all() as { type: string; config: string }[];
        for (const src of sources) {
          const cfg = JSON.parse(src.config || '{}');
          const paths: string[] = [
            cfg.root_path, cfg.archives_path, cfg.books_path,
          ].filter(Boolean);
          for (const p of paths) {
            const srcRoot = resolve(p.startsWith('/') || p.startsWith('\\\\') || /^[A-Za-z]:/.test(p)
              ? p
              : resolve(dataDir, p));
            if (resolved.startsWith(srcRoot + sep) || resolved.startsWith(srcRoot + '/')) {
              inSource = true;
              break;
            }
          }
          if (inSource) break;
        }
      }

      if (!inDataDir && !inSource) {
        console.error(`[file route] book ${id}: path "${book.primaryFilePath}" is outside all allowed roots (dataDir="${getDataDir()}")`);
        return NextResponse.json({ error: 'Invalid file path' }, { status: 400 });
      }

      content = await readFile(book.primaryFilePath);
    }
    const ext = (book.primaryFormat ?? book.primaryFilePath.split('.').pop() ?? '').toLowerCase();

    const mimeTypes: Record<string, string> = {
      epub: 'application/epub+zip',
      fb2:  'application/x-fictionbook+xml',
      pdf:  'application/pdf',
      mobi: 'application/x-mobipocket-ebook',
      azw3: 'application/vnd.amazon.mobi8-ebook',
      cbz:  'application/vnd.comicbook+zip',
      txt:  'text/plain',
      md:   'text/markdown',
      djvu: 'image/vnd.djvu',
    };

    const mimeType = mimeTypes[ext] || 'application/octet-stream';

    // Build download filename from book title + format
    const safeTitle = book.title.replace(/[<>:"/\\|?*]/g, '_');
    const downloadName = `${safeTitle}.${ext}`;
    // ASCII-safe fallback for filename (replace non-ASCII with _)
    const asciiFallback = downloadName.replace(/[^\x20-\x7E]/g, '_');
    // RFC 5987 encoding for non-ASCII filenames
    const encoded = encodeURIComponent(downloadName).replace(/'/g, '%27');

    return new NextResponse(content.buffer as ArrayBuffer, {
      headers: {
        'Content-Type': mimeType,
        'Content-Disposition': `inline; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`,
      },
    });
  } catch (error) {
    console.error('Book file error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
