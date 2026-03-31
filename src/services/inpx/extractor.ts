import { BlobReader, ZipReader, TextWriter } from '@zip.js/zip.js';
import { readFile } from 'fs/promises';
import { createHash } from 'crypto';
import type { InpxInpEntry, InpxMeta } from './types';

/**
 * Read INPX file once and compute its SHA-256 hash.
 */
export async function readInpxBuffer(inpxPath: string): Promise<{ buffer: Buffer; fileHash: string }> {
  const buffer = await readFile(inpxPath);
  const fileHash = createHash('sha256').update(buffer).digest('hex');
  return { buffer, fileHash };
}

/**
 * Extract .inp entries from an already-loaded INPX buffer (ZIP archive).
 * If `meta` object is provided, populates it with collection.info / version.info
 * found during the same ZIP pass — avoids a second ZIP open.
 */
export async function* extractInpxEntries(
  data: Buffer,
  meta?: InpxMeta,
): AsyncGenerator<InpxInpEntry> {
  const blob = new Blob([new Uint8Array(data)]);
  const reader = new ZipReader(new BlobReader(blob));

  try {
    const entries = await reader.getEntries();

    for (const entry of entries) {
      if (entry.directory) continue;
      const name = entry.filename.toLowerCase();

      if (meta && name === 'collection.info') {
        meta.collectionInfo = (await entry.getData!(new TextWriter('utf-8'))).trim();
      } else if (meta && name === 'version.info') {
        meta.versionInfo = (await entry.getData!(new TextWriter('utf-8'))).trim();
      } else if (name.endsWith('.inp')) {
        const content = await entry.getData!(new TextWriter('utf-8'));
        const contentHash = createHash('sha256').update(content).digest('hex');
        const filename = entry.filename.replace(/\.inp$/i, '');

        yield { filename, content, contentHash };
      }
    }
  } finally {
    await reader.close();
  }
}
