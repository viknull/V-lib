import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';
import { bookService } from '@/services/bookService';
import { materialService } from '@/services/materialService';
import { getDataDir } from '@/utils/fileUtils';
import { readFile } from 'fs/promises';
import { resolve, sep } from 'path';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; materialId: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const { id, materialId } = await params;
    const book = bookService.findByIdOrMd5(id);
    if (!book) return NextResponse.json({ error: 'Book not found' }, { status: 404 });

    const material = materialService.getById(Number(materialId));
    if (!material || material.bookId !== book.id!) {
      return NextResponse.json({ error: 'Material not found' }, { status: 404 });
    }

    if (!material.filePath) {
      return NextResponse.json({ error: 'No file for this material' }, { status: 404 });
    }

    // Path traversal guard
    const resolved = resolve(material.filePath);
    const dataDir = resolve(getDataDir());
    const inDataDir = resolved.startsWith(dataDir + sep) || resolved.startsWith(dataDir + '/');
    if (!inDataDir) {
      console.error(`[material file] path "${material.filePath}" is outside dataDir`);
      return NextResponse.json({ error: 'Invalid file path' }, { status: 400 });
    }

    const content = await readFile(material.filePath);
    const mimeType = material.mimeType || 'application/octet-stream';
    const filename = material.originalFilename || `material_${material.id}`;

    const asciiFallback = filename.replace(/[^\x20-\x7E]/g, '_');
    const encoded = encodeURIComponent(filename).replace(/'/g, '%27');

    return new NextResponse(content, {
      headers: {
        'Content-Type': mimeType,
        'Content-Disposition': `inline; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`,
        'Content-Length': String(content.length),
      },
    });
  } catch (error) {
    console.error('Material file error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
