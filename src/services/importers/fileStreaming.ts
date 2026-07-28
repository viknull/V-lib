import { spawn } from 'child_process';
import { createReadStream } from 'fs';
import { realpath, stat } from 'fs/promises';
import { resolve, sep } from 'path';
import { PassThrough, type Readable } from 'stream';
import yauzl from 'yauzl';
import type { FileContentStream } from './types';

function comparePath(path: string): string {
  return process.platform === 'win32' ? path.toLowerCase() : path;
}

export function isPathInside(path: string, root: string): boolean {
  const candidate = comparePath(resolve(path));
  const boundary = comparePath(resolve(root));
  return candidate === boundary || candidate.startsWith(boundary + sep);
}

export function resolvePathInRoot(root: string, relativePath: string): string {
  const resolved = resolve(root, relativePath);
  if (!isPathInside(resolved, root)) {
    throw new Error('File path escapes the configured source root');
  }
  return resolved;
}

export async function openLocalFileStream(filePath: string, sourceRoot?: string): Promise<FileContentStream> {
  const canonicalPath = await realpath(filePath);
  if (sourceRoot) {
    const canonicalRoot = await realpath(sourceRoot);
    if (!isPathInside(canonicalPath, canonicalRoot)) {
      throw new Error('Resolved file path escapes the configured source root');
    }
  }

  const fileStat = await stat(canonicalPath);
  if (!fileStat.isFile()) throw new Error(`Not a regular file: ${filePath}`);
  return { stream: createReadStream(canonicalPath), size: fileStat.size };
}

/**
 * Materialize a stream only when a caller must transform the entire file.
 * The limit prevents a malformed archive entry from exhausting the process.
 */
export function readStreamToBuffer(stream: Readable, maxBytes = Number.POSITIVE_INFINITY): Promise<Buffer> {
  return new Promise((resolvePromise, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const cleanup = () => {
      stream.removeListener('data', onData);
      stream.removeListener('end', onEnd);
      stream.removeListener('error', onError);
    };
    const onData = (chunk: Buffer | Uint8Array | string) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buffer.length;
      if (total > maxBytes) {
        stream.destroy(new Error(`File exceeds the ${maxBytes} byte buffering limit`));
        return;
      }
      chunks.push(buffer);
    };
    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolvePromise(Buffer.concat(chunks, total));
    };
    const onError = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    stream.on('data', onData);
    stream.once('end', onEnd);
    stream.once('error', onError);
  });
}

/** Open one matching ZIP entry lazily and close the archive when its stream finishes. */
function openMatchingZipEntryStream(
  zipPath: string,
  matches: (entryName: string) => boolean,
  requestedName: string,
): Promise<FileContentStream> {
  return new Promise((resolvePromise, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (openError, zipfile) => {
      if (openError || !zipfile) {
        reject(openError ?? new Error(`Unable to open ZIP archive: ${zipPath}`));
        return;
      }

      let settled = false;
      let closed = false;
      const close = () => {
        if (!closed) {
          closed = true;
          zipfile.close();
        }
      };
      const fail = (error: Error) => {
        if (!settled) {
          settled = true;
          close();
          reject(error);
        }
      };

      zipfile.on('error', fail);
      zipfile.on('entry', (entry) => {
        if (!matches(entry.fileName) || entry.fileName.endsWith('/')) {
          zipfile.readEntry();
          return;
        }

        zipfile.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) {
            fail(streamError ?? new Error(`Unable to read ZIP entry: ${requestedName}`));
            return;
          }

          settled = true;
          const cleanup = () => close();
          stream.once('end', cleanup);
          stream.once('error', cleanup);
          stream.once('close', cleanup);
          resolvePromise({ stream: stream as Readable, size: entry.uncompressedSize });
        });
      });
      zipfile.on('end', () => {
        if (!settled) fail(new Error(`Entry not found in ZIP archive: ${requestedName}`));
      });
      zipfile.readEntry();
    });
  });
}

/** Open one ZIP entry by its exact archive filename. */
export function openZipEntryStream(zipPath: string, entryName: string): Promise<FileContentStream> {
  return openMatchingZipEntryStream(zipPath, (candidate) => candidate === entryName, entryName);
}

/** Open the first regular ZIP entry whose name starts with the requested prefix. */
export function openZipEntryWithPrefixStream(zipPath: string, entryPrefix: string): Promise<FileContentStream> {
  return openMatchingZipEntryStream(zipPath, (candidate) => candidate.startsWith(entryPrefix), entryPrefix);
}

export interface ZipEntriesReadOptions {
  maxEntryBytes?: number;
  maxTotalBytes?: number;
  directChildrenOnly?: boolean;
}

/**
 * Read matching ZIP entries sequentially, keeping bounded decompressed data in
 * memory. The returned map uses the original archive entry names as keys.
 */
export function readZipEntriesWithPrefix(
  zipPath: string,
  entryPrefix: string,
  options: ZipEntriesReadOptions = {},
): Promise<Map<string, Buffer>> {
  const maxEntryBytes = options.maxEntryBytes ?? Number.POSITIVE_INFINITY;
  const maxTotalBytes = options.maxTotalBytes ?? Number.POSITIVE_INFINITY;
  const directChildrenOnly = options.directChildrenOnly ?? false;

  return new Promise((resolvePromise, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (openError, zipfile) => {
      if (openError || !zipfile) {
        reject(openError ?? new Error(`Unable to open ZIP archive: ${zipPath}`));
        return;
      }

      const entries = new Map<string, Buffer>();
      let totalBytes = 0;
      let settled = false;
      let closed = false;
      const close = () => {
        if (!closed) {
          closed = true;
          zipfile.close();
        }
      };
      const fail = (error: Error) => {
        if (!settled) {
          settled = true;
          close();
          reject(error);
        }
      };

      zipfile.on('error', fail);
      zipfile.on('entry', (entry) => {
        const relativeName = entry.fileName.slice(entryPrefix.length);
        const matches = entry.fileName.startsWith(entryPrefix)
          && !entry.fileName.endsWith('/')
          && (!directChildrenOnly || (relativeName.length > 0 && !relativeName.includes('/')));
        if (!matches) {
          zipfile.readEntry();
          return;
        }
        if (entry.uncompressedSize > maxEntryBytes) {
          fail(new Error(`ZIP entry exceeds the ${maxEntryBytes} byte buffering limit: ${entry.fileName}`));
          return;
        }

        zipfile.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) {
            fail(streamError ?? new Error(`Unable to read ZIP entry: ${entry.fileName}`));
            return;
          }
          readStreamToBuffer(stream as Readable, maxEntryBytes)
            .then((data) => {
              totalBytes += data.length;
              if (totalBytes > maxTotalBytes) {
                fail(new Error(`ZIP entries exceed the ${maxTotalBytes} byte buffering limit`));
                return;
              }
              entries.set(entry.fileName, data);
              zipfile.readEntry();
            })
            .catch(fail);
        });
      });
      zipfile.on('end', () => {
        if (settled) return;
        settled = true;
        close();
        resolvePromise(entries);
      });
      zipfile.readEntry();
    });
  });
}

/** Stream a 7z entry through the bundled 7za executable. */
export async function open7zEntryStream(archivePath: string, entryName: string): Promise<FileContentStream> {
  const { path7za } = await import('7zip-bin');
  const child = spawn(path7za, ['e', archivePath, entryName, '-so'], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output = new PassThrough();
  let stderr = '';

  if (!child.stdout || !child.stderr) {
    child.kill();
    throw new Error('Unable to open 7z process streams');
  }

  child.stdout.pipe(output, { end: false });
  child.stderr.on('data', (chunk: Buffer) => {
    if (stderr.length < 8 * 1024) stderr += chunk.toString();
  });
  child.on('error', (error) => output.destroy(error));
  child.on('close', (code) => {
    if (code === 0) {
      output.end();
    } else {
      output.destroy(new Error(`Failed to extract "${entryName}" from 7z archive (${code ?? 'unknown'}): ${stderr.trim()}`));
    }
  });
  output.once('close', () => {
    if (!child.killed && child.exitCode === null) child.kill();
  });

  return { stream: output };
}
