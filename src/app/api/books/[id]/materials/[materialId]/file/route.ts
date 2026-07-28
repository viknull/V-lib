import { NextResponse } from 'next/server';
import { ApiError, withAuth } from '@/libs/apiResponse';
import { readRequiredBookMaterial, type BookMaterialRouteParams } from '@/libs/bookRouteGuards';
import { getDataDir } from '@/utils/fileUtils';
import { createReadStream, statSync } from 'fs';
import { resolve, sep } from 'path';
import { Readable } from 'stream';

export const GET = withAuth<BookMaterialRouteParams>(async (request, context) => {
  const { material } = await readRequiredBookMaterial(context);
  if (!material.filePath) {
    throw new ApiError('No file for this material', 404);
  }

  // Path traversal guard
  const resolved = resolve(material.filePath);
  const dataDir = resolve(/*turbopackIgnore: true*/ getDataDir());
  const inDataDir = resolved.startsWith(dataDir + sep) || resolved.startsWith(dataDir + '/');
  if (!inDataDir) {
    console.error(`[material file] path "${material.filePath}" is outside dataDir`);
    throw new ApiError('Invalid file path', 400);
  }

  const mimeType = material.mimeType || 'application/octet-stream';
  const filename = material.originalFilename || `material_${material.id}`;
  const asciiFallback = filename.replace(/[^\x20-\x7E]/g, '_');
  const encoded = encodeURIComponent(filename).replace(/'/g, '%27');
  const disposition = `inline; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;

  const fileSize = statSync(material.filePath).size;
  const rangeHeader = request.headers.get('range');

  if (rangeHeader) {
    const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
    if (match) {
      const start = match[1] !== '' ? parseInt(match[1], 10) : 0;
      const end = match[2] !== '' ? parseInt(match[2], 10) : fileSize - 1;

      if (start > end || start >= fileSize) {
        return new NextResponse(null, {
          status: 416,
          headers: { 'Content-Range': `bytes */${fileSize}` },
        });
      }

      const clampedEnd = Math.min(end, fileSize - 1);
      const chunkSize = clampedEnd - start + 1;

      const nodeStream = createReadStream(material.filePath, { start, end: clampedEnd });
      const webStream = Readable.toWeb(nodeStream) as ReadableStream;

      return new NextResponse(webStream, {
        status: 206,
        headers: {
          'Content-Type': mimeType,
          'Content-Range': `bytes ${start}-${clampedEnd}/${fileSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(chunkSize),
          'Content-Disposition': disposition,
        },
      });
    }
  }

  // Full file — stream without loading into memory
  const nodeStream = createReadStream(material.filePath);
  const webStream = Readable.toWeb(nodeStream) as ReadableStream;

  return new NextResponse(webStream, {
    status: 200,
    headers: {
      'Content-Type': mimeType,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(fileSize),
      'Content-Disposition': disposition,
    },
  });
}, { logLabel: 'Material file error' });
