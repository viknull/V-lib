import yauzl from 'yauzl';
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

/** Collect chunks from a readable stream into a single Buffer. */
function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on('data', (chunk: Buffer) => chunks.push(chunk));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

/**
 * Extract .inp entries from an INPX buffer (ZIP archive) using yauzl + native zlib.
 * Returns all entries at once — caller can iterate the array twice without re-decompressing.
 * If `meta` object is provided, also populates collection.info / version.info.
 */
export function extractInpxEntries(
  data: Buffer,
  meta?: InpxMeta,
): Promise<InpxInpEntry[]> {
  return new Promise((resolve, reject) => {
    (yauzl as any).fromBuffer(data, { lazyEntries: true }, (err: Error | null, zipfile: any) => {
      if (err) return reject(err);

      const results: InpxInpEntry[] = [];

      zipfile.readEntry();

      zipfile.on('entry', (entry: any) => {
        const name: string = entry.fileName.toLowerCase();

        const isMetaFile = meta && (name === 'collection.info' || name === 'version.info');
        const isInp = name.endsWith('.inp');

        if (!isMetaFile && !isInp) {
          zipfile.readEntry();
          return;
        }

        zipfile.openReadStream(entry, (streamErr: Error | null, stream: NodeJS.ReadableStream) => {
          if (streamErr) {
            zipfile.readEntry();
            return;
          }

          streamToBuffer(stream).then((buf) => {
            if (meta && name === 'collection.info') {
              meta.collectionInfo = buf.toString('utf-8').trim();
            } else if (meta && name === 'version.info') {
              meta.versionInfo = buf.toString('utf-8').trim();
            } else {
              const content = buf.toString('utf-8');
              const contentHash = createHash('sha256').update(content).digest('hex');
              const filename = entry.fileName.replace(/\.inp$/i, '');
              results.push({ filename, content, contentHash });
            }
            zipfile.readEntry();
          }).catch(() => zipfile.readEntry());
        });
      });

      zipfile.on('end', () => resolve(results));
      zipfile.on('error', reject);
    });
  });
}
