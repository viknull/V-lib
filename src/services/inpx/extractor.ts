import yauzl from 'yauzl';
import { readFile } from 'fs/promises';
import { createHash } from 'crypto';
import type { InpxCatalog, InpxInpEntry, InpxManifestEntry, InpxMeta } from './types';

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

function openInpxFile(inpxPath: string): Promise<any> {
  return new Promise((resolve, reject) => {
    (yauzl as any).open(inpxPath, { lazyEntries: true, autoClose: true }, (error: Error | null, zipfile: any) => {
      if (error) reject(error);
      else resolve(zipfile);
    });
  });
}

function readNextZipEntry(zipfile: any): Promise<any | null> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      zipfile.removeListener('entry', onEntry);
      zipfile.removeListener('end', onEnd);
      zipfile.removeListener('error', onError);
    };
    const onEntry = (entry: any) => {
      cleanup();
      resolve(entry);
    };
    const onEnd = () => {
      cleanup();
      resolve(null);
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };

    zipfile.once('entry', onEntry);
    zipfile.once('end', onEnd);
    zipfile.once('error', onError);
    zipfile.readEntry();
  });
}

function readZipEntryBuffer(zipfile: any, entry: any): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    zipfile.openReadStream(entry, (error: Error | null, stream: NodeJS.ReadableStream) => {
      if (error) {
        reject(error);
        return;
      }
      streamToBuffer(stream).then(resolve, reject);
    });
  });
}

function toManifestEntry(entry: any): InpxManifestEntry {
  return {
    entryPath: entry.fileName,
    filename: entry.fileName.replace(/\.inp$/i, ''),
    crc32: Number(entry.crc32) >>> 0,
    compressedSize: Number(entry.compressedSize) || 0,
    uncompressedSize: Number(entry.uncompressedSize) || 0,
  };
}

/**
 * Read only the INPX ZIP central directory. No .inp payload is decompressed.
 * This is the cheap preflight used by incremental updates.
 */
export async function readInpxCatalog(inpxPath: string): Promise<InpxCatalog> {
  const zipfile = await openInpxFile(inpxPath);
  const manifest: InpxManifestEntry[] = [];
  const meta: InpxMeta = { collectionInfo: null, versionInfo: null, structureInfo: null };

  try {
    while (true) {
      const entry = await readNextZipEntry(zipfile);
      if (!entry) break;
      const name = String(entry.fileName).toLowerCase();
      if (name.endsWith('.inp')) {
        manifest.push(toManifestEntry(entry));
      } else if (name === 'collection.info' || name === 'version.info' || name === 'structure.info') {
        const value = (await readZipEntryBuffer(zipfile, entry)).toString('utf-8').trim();
        if (name === 'collection.info') meta.collectionInfo = value;
        else if (name === 'version.info') meta.versionInfo = value;
        else meta.structureInfo = value;
      }
    }
  } finally {
    try { zipfile.close(); } catch { /* already closed by yauzl */ }
  }

  return { manifest, meta };
}

export async function readInpxManifest(inpxPath: string): Promise<InpxManifestEntry[]> {
  return (await readInpxCatalog(inpxPath)).manifest;
}

/**
 * Stream selected .inp payloads from one open INPX archive. At most one entry
 * is materialized at a time; unchanged entries are skipped using only central
 * directory metadata.
 */
export async function* iterateInpxEntries(
  inpxPath: string,
  selectedEntryPaths: ReadonlySet<string>,
): AsyncGenerator<InpxInpEntry> {
  if (selectedEntryPaths.size === 0) return;

  const zipfile = await openInpxFile(inpxPath);
  try {
    while (true) {
      const entry = await readNextZipEntry(zipfile);
      if (!entry) break;
      if (!selectedEntryPaths.has(entry.fileName)) continue;

      const manifest = toManifestEntry(entry);
      const buffer = await readZipEntryBuffer(zipfile, entry);
      const content = buffer.toString('utf-8');
      yield {
        ...manifest,
        content,
        // Hash the decoded content for compatibility with the legacy cache.
        contentHash: createHash('sha256').update(content).digest('hex'),
      };
    }
  } finally {
    try { zipfile.close(); } catch { /* already closed by yauzl */ }
  }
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

        const isMetaFile = meta && (
          name === 'collection.info' || name === 'version.info' || name === 'structure.info'
        );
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
            } else if (meta && name === 'structure.info') {
              meta.structureInfo = buf.toString('utf-8').trim();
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
