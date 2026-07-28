import { createReadStream } from 'fs';
import { createHash } from 'crypto';
import { join, resolve, sep } from 'path';
import { access, constants } from 'fs/promises';

/** Returns the absolute path to the data directory */
export function getDataDir(): string {
  return process.env.DATA_DIR || process.cwd().concat(sep, 'data');
}

/** Returns the absolute root path for a library given its relative path */
export function resolveLibraryPath(rootPath: string): string {
  return join(/*turbopackIgnore: true*/ getDataDir(), rootPath);
}

/**
 * Validates that a relative path stays within DATA_DIR.
 * Rejects absolute paths and path traversal (../).
 */
export function validateRootPath(relPath: string): { valid: boolean; error?: string } {
  if (!relPath || relPath.trim() === '') {
    return { valid: false, error: 'Path is empty' };
  }
  if (relPath.startsWith('/') || /^[A-Za-z]:/.test(relPath)) {
    return { valid: false, error: 'Absolute paths are not allowed. Use a relative path.' };
  }
  const dataDir = resolve(/*turbopackIgnore: true*/ getDataDir()); // normalize away any trailing separators
  const resolved = resolve(join(/*turbopackIgnore: true*/ dataDir, relPath));
  if (!resolved.startsWith(dataDir + sep) && resolved !== dataDir) {
    return { valid: false, error: 'Path must be inside the data directory.' };
  }
  return { valid: true };
}

/**
 * Hashes a file with SHA-256 by reading in 64 KB chunks.
 * Non-blocking: does not load the whole file into memory.
 */
export function hashFile(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(/*turbopackIgnore: true*/ filePath, { highWaterMark: 64 * 1024 });
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

/** Hashes an in-memory buffer with SHA-256 (used for upload where data is already in RAM) */
export function hashBuffer(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * Strict filename sanitizer.
 * Removes: control chars, FS-invalid chars (/\:*?"<>|),
 * Unicode zero-width / direction overrides / BOM / specials.
 * Collapses spaces, trims leading/trailing dots and spaces, truncates to 200 chars.
 */
export function sanitizeFilename(name: string): string {
  const safe = name
    .replace(/[\x00-\x1F\x7F\x80-\x9F]/g, '')
    .replace(/[/\\:*?"<>|]/g, '')
    .replace(/[\uFEFF\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFFF0-\uFFFF]/g, '')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 200);

  return safe || 'unnamed';
}

/**
 * Finds a unique filename in `dir` by appending (1), (2), … on conflict.
 * Returns just the filename (not full path).
 */
export async function resolveUniqueFilename(dir: string, filename: string): Promise<string> {
  const dotIdx = filename.lastIndexOf('.');
  const base = dotIdx > 0 ? filename.slice(0, dotIdx) : filename;
  const ext = dotIdx > 0 ? filename.slice(dotIdx) : '';

  let candidate = filename;
  let counter = 1;
  while (true) {
    try {
      await access(join(/*turbopackIgnore: true*/ dir, candidate), constants.F_OK);
      candidate = `${base} (${counter})${ext}`;
      counter++;
    } catch {
      return candidate;
    }
  }
}
